const TELEGRAM_API_URL = 'https://api.telegram.org'
const TELEGRAM_TIMEOUT_MS = 12000
const TIMEOUT_CODES = new Set([
  'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
])

function isTimeout(error) {
  return error?.name === 'TimeoutError' || error?.name === 'AbortError' ||
    TIMEOUT_CODES.has(error?.code)
}

function connectTimeout(error) {
  return error?.code === 'UND_ERR_CONNECT_TIMEOUT' ||
    (error?.code === 'ETIMEDOUT' && error?.syscall === 'connect')
}

function onlyConnectTimeouts(error) {
  const root = error?.cause || error
  if (Array.isArray(root?.errors)) {
    return root.errors.length > 0 && root.errors.every(connectTimeout)
  }
  return connectTimeout(root)
}

async function requestTelegram(botToken, method, payload, bot) {
  const started = performance.now()
  const signal = AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
  const canRetry = bot === 'main' && method === 'sendMessage'
  const operation = method === 'sendMessage'
    ? (payload?.reply_to_message_id == null ? 'send' : 'reply')
    : 'other'
  let response, data
  let phase = 'request'

  try {
    const url = `${TELEGRAM_API_URL}/bot${botToken}/${method}`
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
      // A redirected POST could already have reached the first destination.
      ...(canRetry ? { redirect: 'error' } : {}),
    }

    try {
      response = await fetch(url, options)
    } catch (cause) {
      // Only retry a proven connection failure. Store sends have their own retry loop.
      if (!canRetry || signal.aborted || !onlyConnectTimeouts(cause) ||
          performance.now() - started >= TELEGRAM_TIMEOUT_MS - 1000) throw cause

      console.warn('TELEGRAM_TRANSPORT', { bot, operation, phase: 'connect', action: 'retry' })
      response = await fetch(url, options)
    }

    phase = 'body'
    data = await response.json()
  } catch (cause) {
    const root = cause?.cause || cause
    const timedOut = signal.aborted || isTimeout(cause) || isTimeout(root) ||
      (Array.isArray(root?.errors) && root.errors.some(isTimeout))

    if (response && !timedOut && cause?.name === 'SyntaxError') {
      data = null
    } else {
      throw transportError(cause, { timedOut, bot, operation, phase, status: response?.status })
    }
  }

  if (!data || typeof data !== 'object') {
    const error = new Error('Invalid Telegram API response')
    error.code = 'TELEGRAM_INVALID_RESPONSE'
    error.statusCode = response.status
    throw error
  }

  if (!response.ok || data.ok !== true) {
    const status = Number(
      data.error_code || response.status || 0
    )

    const error = new Error(
      String(data.description || `Telegram ${method} failed`)
        .slice(0, 240)
    )

    error.code = status
      ? `TELEGRAM_HTTP_${status}`
      : 'TELEGRAM_API_ERROR'

    error.statusCode = response.status

    throw error
  }

  return data
}

function transportError(cause, { timedOut, bot, operation, phase, status }) {
  const error = new Error(
    timedOut
      ? 'Telegram request timed out'
      : 'Telegram network request failed'
  )

  error.code = timedOut
    ? 'TELEGRAM_TIMEOUT'
    : 'TELEGRAM_NETWORK_ERROR'

  const root = cause?.cause || cause
  const clean = (value) => String(value ?? '').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi, '[REDACTED]').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 500)
  const detail = (item) => ({
    name: clean(item?.name),
    message: clean(item?.message),
    code: clean(item?.code),
    errno: clean(item?.errno),
    syscall: clean(item?.syscall)
  })
  error.cause = {
    ...detail(root),
    errors: Array.isArray(root?.errors) ? root.errors.slice(0, 3).map(detail) : []
  }
  if (status) error.statusCode = status
  console.warn('TELEGRAM_TRANSPORT', {
    bot, operation, phase: phase === 'request' && onlyConnectTimeouts(cause) ? 'connect' : phase,
    code: error.code, action: 'failed',
  })
  return error
}

function isTelegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN)
}

function isAuthorStoreTelegramConfigured() {
  return Boolean(process.env.TELEGRAM_AUTHOR_STORE_BOT_TOKEN)
}
function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function html(value) {
  return escapeHtml(value)
}

export function paymentReportIdentityLines(user, userId) {
  const name = String(user?.name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160)
  const username = String(user?.username || '').replace(/[\r\n\t]+/g, ' ').trim().replace(/^@+/, '').slice(0, 160)

  return [
    `👤 Name: <b>${html(name || 'Unavailable')}</b>`,
    `🔗 Username: <b>${html(username ? '@' + username : 'Unavailable')}</b>`,
    !username && userId ? `🆔 User ID: <code>${html(userId)}</code>` : '',
  ].filter(Boolean)
}

export async function resolvePaymentReportIdentity(db, userId) {
  if (!userId) return null

  try {
    const { data, error } = await db
      .from('users')
      .select('name,username')
      .eq('id', userId)
      .maybeSingle()

    if (error) throw error
    return data || null
  } catch {
    return null
  }
}

const paymentReportIdentities = new WeakMap()

export async function orderPaymentReportIdentityLines(db, order) {
  const userId = order?.buyer_id || order?.user_id

  if (!order || typeof order !== 'object') {
    return paymentReportIdentityLines(null, userId)
  }

  if (!paymentReportIdentities.has(order)) {
    paymentReportIdentities.set(
      order,
      resolvePaymentReportIdentity(db, userId)
    )
  }

  return paymentReportIdentityLines(
    await paymentReportIdentities.get(order),
    userId
  )
}
export async function callTelegram(method, payload) {
  if (!isTelegramConfigured()) {
    return { ok: false, skipped: true }
  }

  return requestTelegram(
    process.env.TELEGRAM_BOT_TOKEN,
    method,
    payload,
    'main'
  )
}
export async function callAuthorStoreTelegram(method, payload) {
  if (!isAuthorStoreTelegramConfigured()) {
    return { ok: false, skipped: true }
  }

  return requestTelegram(
    process.env.TELEGRAM_AUTHOR_STORE_BOT_TOKEN,
    method,
    payload,
    'author_store'
  )
}

export async function sendTelegramMessage(text, options = {}) {
  const chatId = options.chat_id || process.env.TELEGRAM_ADMIN_CHAT_ID
  if (!chatId) return { ok: false, skipped: true }

  return callTelegram('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: false,
    reply_to_message_id: options.reply_to_message_id,
    allow_sending_without_reply: true,
    reply_markup: options.reply_markup,
  })
}

export async function sendAuthorStoreTelegramMessage(text, options = {}) {
  const chatId = options.chat_id
  if (!chatId) return { ok: false, skipped: true }

  return callAuthorStoreTelegram('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: false,
    reply_to_message_id: options.reply_to_message_id,
    allow_sending_without_reply: true,
    reply_markup: options.reply_markup,
  })
}

export async function replyTelegram(chatId, messageId, text, options = {}) {
  return sendTelegramMessage(text, {
    chat_id: chatId,
    reply_to_message_id: messageId,
    reply_markup: options.reply_markup,
  })
}

export async function editTelegramMessage(chatId, messageId, text, options = {}) {
  return callTelegram('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: false,
    reply_markup: options.reply_markup,
  })
}

export async function answerCallbackQuery(callbackQueryId, text, showAlert = false) {
  return callTelegram('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert,
  })
}

export async function answerAuthorStoreCallbackQuery(callbackQueryId, text, showAlert = false) {
  return callAuthorStoreTelegram('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert,
  })
}

export async function editAuthorStoreTelegramMessage(chatId, messageId, text, options = {}) {
  return callAuthorStoreTelegram('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: false,
    reply_markup: options.reply_markup,
  })
}

export function reviewKeyboard(paymentId) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Approve', callback_data: `pay_ok:${paymentId}` },
        { text: '❌ Reject', callback_data: `pay_no:${paymentId}` },
      ],
      [
        { text: '🔎 Open Admin', url: process.env.ADMIN_PAYMENT_URL || 'https://admin.shadowerabook.site/payment' },
      ],
    ],
  }
}

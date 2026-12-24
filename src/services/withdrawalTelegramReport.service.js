import { timingSafeEqual } from 'node:crypto'
import { supabase } from '../config/supabase.js'
import { withdrawalMiniAppActions } from '../telegramWithdrawal/reportActions.js'
import { deliverWithdrawalQr } from '../telegramWithdrawal/qrDelivery.js'

const TABLE = 'author_store_withdrawal_telegram_reports'
const ADMIN = 'https://admin.shadowerabook.site/withdraw'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const labels = {
  in_review: ['💸 NEW WITHDRAWAL REQUEST', '🟠 In Review'],
  approved: ['📋 WITHDRAWAL APPROVED', '🔵 Approved'],
  paid: ['✅ WITHDRAWAL PAID', '🟢 Paid'],
  rejected: ['❌ WITHDRAWAL REJECTED', '🔴 Rejected'],
  cancelled: ['🚫 WITHDRAWAL CANCELLED', '⚪ Cancelled'],
}
const clean = (value, max = 150) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max)
const html = value => clean(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const money = value => value !== null && value !== '' && value !== undefined && Number.isFinite(Number(value)) ? `$${Number(value).toFixed(2)}` : 'Unavailable'
function time(value) {
  const d = new Date(value)
  if (!value || !Number.isFinite(d.getTime())) return 'Unavailable'
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Phnom_Penh', day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', hour12:false }).format(d)
}
function adminUrl(id, status = 'in_review', action = '') {
  if (!UUID.test(String(id))) throw new Error('Invalid withdrawal ID')
  const u = new URL(ADMIN)
  u.searchParams.set('tab', 'store')
  u.searchParams.set('withdrawal', id)
  u.searchParams.set('status', status)
  if (action) u.searchParams.set('action', action)
  return u.toString()
}
function qrUrl(method) {
  try {
    const u = new URL(String(method?.qr_image_url || ''))
    if (u.protocol !== 'https:' || u.username || u.password) return null
    return u.toString()
  } catch { return null }
}

// Standard Telegram HTML: no custom fonts, HTML form, or simulated keyboard.
function webhookSecret() {
  const value = String(process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_WEBHOOK_SECRET || '').trim()
  return /^[A-Za-z0-9_-]{32,256}$/.test(value) ? value : ''
}
function nativeQrEnabled() {
  return (process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_ENABLED === 'true' || process.env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED === 'true') && Boolean(webhookSecret())
}

export function buildWithdrawalTelegramReport(withdrawal, snapshot, { nativeQr = nativeQrEnabled() } = {}) {
  const status = String(withdrawal.status || '')
  if (!labels[status]) throw new Error('Unknown withdrawal status')
  const method = withdrawal.payment_method_snapshot || {}
  const [title, statusLabel] = labels[status]
  const name = snapshot.author_name || 'Unavailable'
  const username = clean(snapshot.author_username).replace(/^@+/, '')
  const balance = Number.isSafeInteger(snapshot.available_balance_cents) ? money(snapshot.available_balance_cents / 100) : 'Unavailable'
  const open = status === 'in_review' || status === 'approved'
  const link = adminUrl(withdrawal.id, status)
  const qr = open ? qrUrl(method) : null
  const rows = [
    `<b>${title}</b>`,
    `👤 Author: <b>${html(name)}</b>`,
    `🔗 Username: ${username ? '@' + html(username) : 'Unavailable'}`,
    '📚 Source: Author Store · Book/PDF',
    `💰 Balance before request: <b>${balance}</b>`,
    `💸 Requested amount: <b>${money(withdrawal.amount_usd)}</b>`,
    `🏦 Bank: ${html(method.bank_name || 'Unavailable')}`,
    `👤 Account: ${html(method.account_name || 'Unavailable')}`,
    ...(open && !qr ? ['📷 QR: Not available'] : []),
    `📅 Requested: ${time(withdrawal.requested_at || withdrawal.created_at)} (KH)`,
    `📌 Status: <b>${statusLabel}</b>`,
  ]
  if (status === 'paid') rows.push(`💵 Paid: <b>${money(withdrawal.paid_amount_usd)}</b>`, `🕒 Recorded: ${time(withdrawal.paid_at)} (KH)`)
  // All financial actions are HTTPS navigation to authenticated Admin, never Telegram mutations.
  const keyboard = []
  const action = (text, intent) => ({ text, url: adminUrl(withdrawal.id, status, intent) })
  if (qr) keyboard.push([nativeQr ? { text: '📷 View QR', callback_data: `wdqr:${withdrawal.id}` } : action('📷 View QR', 'qr')])
  const miniAppRows = withdrawalMiniAppActions(withdrawal)
  if (miniAppRows !== null) {
    keyboard.push(...miniAppRows)
  } else {
    // Legacy mode remains available until the secured Telegram payment feature is enabled.
    if (status === 'in_review') keyboard.push([action('✅ Approve', 'approve'), action('❌ Reject', 'reject')])
    if (status === 'approved') {
      keyboard.push([action('💳 Record Payment', 'payment')])
      if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) keyboard.push([action('❌ Reject', 'reject')])
    }
  }
  if (status === 'paid') keyboard.push([action('🧾 Payment Details', 'paid')])
  keyboard.push([{ text: '🔗 Open Web Admin', url: link }])
  return { text: rows.join('\n'), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: keyboard } }
}

function config() {
  const token = String(process.env.TELEGRAM_WITHDRAWAL_BOT_TOKEN || '').trim()
  const chat = String(process.env.TELEGRAM_WITHDRAWAL_REPORT_CHAT_ID || '').trim()
  if (!token || !/^-\d+$/.test(chat)) throw new Error('Withdrawal Telegram configuration missing')
  return { token, chat }
}
async function call(method, payload) {
  const { token } = config()
  let response
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(12000),
    })
  } catch (e) { throw new Error(`Withdrawal Telegram ${method} network error (${e?.name || 'Error'})`) }
  const result = await response.json().catch(() => null)
  if (!response.ok || result?.ok !== true) {
    const migration = result?.parameters?.migrate_to_chat_id
    const description = String(result?.description || 'Invalid Telegram response').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi, '[REDACTED]').slice(0, 200)
    throw new Error(`Withdrawal Telegram ${method}: ${response.status} ${description}${migration ? `; new chat ID: ${migration}` : ''}`)
  }
  return result.result
}

export async function notifyNewAuthorStoreWithdrawal(withdrawal, authorPage, availableBalanceCents) {
  const { chat } = config()
  if (!UUID.test(String(withdrawal.id))) throw new Error('Invalid withdrawal ID')
  if (withdrawal.status !== 'in_review') throw new Error('Expected new withdrawal')
  const snapshot = {
    withdrawal_id: withdrawal.id,
    chat_id: chat,
    author_name: clean(authorPage?.page_name || authorPage?.page_username),
    author_username: clean(authorPage?.page_username),
    available_balance_cents: Number.isSafeInteger(availableBalanceCents) ? availableBalanceCents : null,
    delivery_state: 'claimed',
  }
  const { error: claimError } = await supabase.from(TABLE).insert(snapshot)
  if (claimError?.code === '23505') return { sent: false, reason: 'already_claimed' }
  if (claimError) throw claimError
  // Claim before sending: no automatic retry after an ambiguous network failure.
  // This avoids duplicate notifications; failed/claimed rows need explicit reconciliation.
  let sent
  try {
    sent = await call('sendMessage', { chat_id: chat, ...buildWithdrawalTelegramReport(withdrawal, snapshot) })
    if (!Number.isSafeInteger(sent?.message_id) || String(sent?.chat?.id) !== chat) throw new Error('Unexpected Telegram send response')
  } catch (error) {
    const { error: saveError } = await supabase.from(TABLE).update({ delivery_state: 'failed' }).eq('withdrawal_id', withdrawal.id).eq('delivery_state', 'claimed')
    if (saveError) console.error('WITHDRAWAL TELEGRAM FAILED STATE NOT SAVED', { withdrawal_id: withdrawal.id })
    throw error
  }
  const { error } = await supabase.from(TABLE).update({ delivery_state: 'sent', message_id: sent.message_id }).eq('withdrawal_id', withdrawal.id).eq('delivery_state', 'claimed')
  if (error) throw new Error('Telegram message sent; report mapping not saved. Do not resend blindly.')
  // Catch a status update that completed during initial message delivery.
  const { data: latest, error: readError } = await supabase.from('author_store_withdrawal_requests').select('*').eq('id', withdrawal.id).maybeSingle()
  if (readError) throw readError
  if (latest && latest.status !== withdrawal.status) await notifyAuthorStoreWithdrawalStatus(latest)
  return { sent: true, message_id: sent.message_id }
}

export async function notifyAuthorStoreWithdrawalStatus(withdrawal) {
  const { chat } = config()
  const { data: snapshot, error } = await supabase.from(TABLE).select('chat_id,message_id,author_name,author_username,available_balance_cents,delivery_state').eq('withdrawal_id', withdrawal.id).maybeSingle()
  if (error) throw error
  if (!snapshot || snapshot.delivery_state !== 'sent' || !snapshot.message_id) return { edited: false, reason: 'original_report_not_mapped' }
  if (snapshot.chat_id !== chat) throw new Error('Withdrawal report group changed; reconcile original report before editing')
  // Read the current committed state, not the status requested by a client.
  const { data: latest, error: readError } = await supabase.from('author_store_withdrawal_requests').select('*').eq('id', withdrawal.id).maybeSingle()
  if (readError) throw readError
  if (!latest) return { edited: false, reason: 'request_missing' }
  try {
    await call('editMessageText', { chat_id: chat, message_id: Number(snapshot.message_id), ...buildWithdrawalTelegramReport(latest, snapshot) })
  } catch (error) {
    if (!String(error.message).includes('message is not modified')) throw error
  }
  return { edited: true }
}


// Read-only callback: never calls payout approval, transfer, or settlement APIs.
export function buildWithdrawalQrView(withdrawal, { withImage = true } = {}) {
  if (!['in_review', 'approved'].includes(withdrawal.status)) return null
  const method = withdrawal.payment_method_snapshot || {}
  const qr = qrUrl(method)
  if (!qr) return null
  const id = withdrawal.id
  const keyboard = { inline_keyboard: [
    [{ text: '💾 Save / Download QR', url: adminUrl(id, withdrawal.status, 'qr') }],
    [{ text: '‹ Back', callback_data: `wdback:${id}` }],
  ] }
  const lines = [
    '<b>📷 PAYMENT QR</b>',
    `🏦 Bank: <b>${html(method.bank_name || 'Unavailable')}</b>`,
    `👤 Account: <b>${html(method.account_name || 'Unavailable')}</b>`,
    `💸 Requested: <b>${money(withdrawal.amount_usd)}</b>`,
  ]
  if (!withImage) return {
    text: [...lines, 'QR preview unavailable. Use Save / Download QR to open the original in Web Admin.'].join('\n'),
    parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: keyboard,
  }
  return {
    rich_message: {
      html: lines.map(line => `<p>${line}</p>`).join('') + '<img src="tg://photo?id=payment_qr"/>',
      media: [{ id: 'payment_qr', media: { type: 'photo', media: qr } }],
    },
    reply_markup: keyboard,
  }
}

export function validWithdrawalWebhookSecret(provided, expected = webhookSecret()) {
  if (typeof provided !== 'string' || !expected || !/^[A-Za-z0-9_-]{32,256}$/.test(expected) || provided.length !== expected.length) return false
  const a = Buffer.from(provided), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

// Dependency injection supports offline checks without contacting Telegram or Supabase.
export function createWithdrawalTelegramWebhook({ db = supabase, api = call, enabled = nativeQrEnabled, getSecret = webhookSecret, getChat = () => config().chat } = {}) {
  return async function withdrawalTelegramWebhook(req, res) {
    if (!enabled() || !validWithdrawalWebhookSecret(req.get('X-Telegram-Bot-Api-Secret-Token'), getSecret())) return res.sendStatus(403)
    const q = req.body?.callback_query
    if (!q || typeof q.id !== 'string') return res.sendStatus(200)
    const match = /^(wdqr|wdback):([0-9a-f-]{36})$/i.exec(String(q.data || ''))
    if (!match || !UUID.test(match[2])) return res.sendStatus(200)
    const id = match[2].toLowerCase(), action = match[1].toLowerCase()
    const answer = (text, show_alert = false) => api('answerCallbackQuery', { callback_query_id: q.id, text, show_alert }).catch(() => {})
    let answered = false
    try {
      const chat = getChat()
      if (String(q.message?.chat?.id) !== chat || !Number.isSafeInteger(q.message?.message_id) || !Number.isSafeInteger(q.from?.id) || q.from?.is_bot !== false) {
        await answer('This action is not available here.', true); return res.sendStatus(200)
      }
      const { data: snapshot, error } = await db.from(TABLE).select('chat_id,message_id,author_name,author_username,available_balance_cents,delivery_state').eq('withdrawal_id', id).maybeSingle()
      if (error) throw error
      if (!snapshot || snapshot.delivery_state !== 'sent' || snapshot.chat_id !== chat || Number(snapshot.message_id) !== q.message.message_id) {
        await answer('Original withdrawal report not found.', true); return res.sendStatus(200)
      }
      // A private group is not an authorization mechanism by itself.
      const member = await api('getChatMember', { chat_id: chat, user_id: q.from.id })
      if (!['creator', 'administrator'].includes(member?.status)) {
        await answer('Withdrawal group administrators only.', true); return res.sendStatus(200)
      }
      const load = async () => {
        const { data, error: readError } = await db.from('author_store_withdrawal_requests').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
        if (readError) throw readError
        return data
      }
      const latest = await load()
      if (!latest) { await answer('Request no longer available.', true); return res.sendStatus(200) }
      const target = { chat_id: chat, message_id: Number(snapshot.message_id) }
      const edit = async payload => {
        try { await api('editMessageText', { ...target, ...payload }) }
        catch (error) { if (!String(error.message).includes('message is not modified')) throw error }
      }
      await answer(action === 'wdqr' ? 'Opening QR…' : 'Returning to report…'); answered = true
      if (action === 'wdqr') {
        // Telegram Bot API supports sendPhoto, not rich_message in editMessageText.
        // Keep the original report intact; admins can long-press to save the photo.
        await deliverWithdrawalQr(api, chat, latest)
      } else {
        await edit(buildWithdrawalTelegramReport(latest, snapshot, { nativeQr: true }))
      }
      // If settlement changed while the QR was opening, restore the latest report.
      const current = await load()
      if (current && current.status !== latest.status) await edit(buildWithdrawalTelegramReport(current, snapshot, { nativeQr: true }))
      return res.sendStatus(200)
    } catch (error) {
      if (!answered) await answer('Unable to open this view. Use Web Admin.', true)
      console.error('WITHDRAWAL TELEGRAM QR CALLBACK FAILED', { withdrawal_id: id, code: error?.code || error?.name || 'ERROR' })
      // Do not replay a UI action automatically; no financial state has changed.
      return res.sendStatus(200)
    }
  }
}
export const handleWithdrawalTelegramWebhook = createWithdrawalTelegramWebhook()

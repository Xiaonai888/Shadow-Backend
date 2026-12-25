import { createHmac, timingSafeEqual } from 'node:crypto'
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
      body: JSON.stringify(payload), signal: AbortSignal.timeout(method === 'getChatMember' ? 20000 : 12000),
    })
  } catch (e) {
    const code = String(e?.cause?.code || e?.code || e?.name || 'Error').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)
    throw new Error(`Withdrawal Telegram ${method} network error (${code})`)
  }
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
    if (req.body?.message) {
      if (await uiDemoReply(req.body.message, api, getChat())) return res.sendStatus(200)
    }
    const q = req.body?.callback_query
    if (q?.data?.startsWith('wdui:')) {
      await uiDemoCallback(q, api, db, getChat())
      return res.sendStatus(200)
    }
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

const WD_UI_DEMO = /^wdui:([qarxsc]):([0-9a-f-]{36}):([0-9a-f]{16})$/i
const WD_UI_REPLY = /\[WDUI:(receipt|reference|note|reason):([0-9a-f-]{36})\]/i
function uiDemoEnabled() { return nativeQrEnabled() && Boolean(webhookSecret()) }
function uiDemoSignature(mode, userId) {
  return createHmac('sha256', webhookSecret()).update('wd-ui-demo:' + mode + ':' + userId.toLowerCase()).digest('hex').slice(0, 16)
}
function uiDemoButton(text, mode, userId) {
  return { text, callback_data: 'wdui:' + mode + ':' + userId.toLowerCase() + ':' + uiDemoSignature(mode, userId) }
}
// Preserve the existing 1/2/1 Report UI. No fake withdrawal is inserted into Supabase.
export function buildWithdrawalUiTestReport(withdrawal, snapshot, userId) {
  if (!uiDemoEnabled()) throw Error('Enable the existing native QR webhook and secret before sending an interactive demo')
  if (!UUID.test(String(userId || ''))) throw Error('Invalid demo author user ID')
  const original = buildWithdrawalTelegramReport(withdrawal, snapshot, { nativeQr: true })
  const keyboard = [
    [uiDemoButton('✅ Approve', 'a', userId), uiDemoButton('❌ Reject', 'r', userId)],
    [{ text: '🔗 Open Web Admin', url: ADMIN }],
  ]
  return { ...original, text: '🧪 TEST ONLY — NO REAL PAYMENT\n\n' + original.text, reply_markup: { inline_keyboard: keyboard } }
}
// Send the demo as a single photo report, keeping its original text and buttons.
export async function sendWithdrawalUiTestReport(withdrawal, snapshot, userId) {
  const { chat } = config()
  const report = buildWithdrawalUiTestReport(withdrawal, snapshot, userId)
  const photo = qrUrl(withdrawal.payment_method_snapshot)
  if (!photo) throw new Error('Demo QR unavailable')
  const { text, parse_mode, reply_markup } = report
  return call('sendPhoto', { chat_id: chat, photo, caption: text, parse_mode, reply_markup })
}
async function uiDemoProfile(db, userId) {
  const page = await db.from('author_pages').select('id,page_name,page_username')
    .eq('user_id', userId).eq('status', 'active').limit(1).maybeSingle()
  if (page.error) throw page.error
  if (!page.data) throw Error('Demo author page not found')
  const method = await db.from('author_payment_methods').select('bank_name,account_name,qr_image_url')
    .eq('user_id', userId).eq('status', 'active').order('is_primary', { ascending: false }).limit(1).maybeSingle()
  if (method.error) throw method.error
  if (!method.data) throw Error('Demo payment method not found')
  return { page: page.data, method: method.data }
}
async function uiDemoAdmin(api, chat, from) {
  if (!Number.isSafeInteger(from?.id) || from?.id <= 0 || from?.is_bot !== false) return false
  let member
  try {
    member = await api('getChatMember', { chat_id: chat, user_id: from.id })
  } catch (error) {
    if (!String(error?.message || '').includes('getChatMember network error')) throw error
    // Retry only the read-only authorization check, never a message or payment.
    member = await api('getChatMember', { chat_id: chat, user_id: from.id })
  }
  return ['creator','administrator'].includes(member?.status)
}
async function uiDemoMessage(api, chat, text, replyTo, keyboard) {
  const payload = { chat_id: chat, text }
  if (Number.isSafeInteger(replyTo)) payload.reply_to_message_id = replyTo
  if (keyboard) payload.reply_markup = { inline_keyboard: keyboard }
  return api('sendMessage', payload)
}
async function uiDemoPrompt(api, chat, step, userId, message, replyTo) {
  return api('sendMessage', {
    chat_id: chat, text: message + '\n\n[WDUI:' + step + ':' + userId + ']',
    reply_to_message_id: replyTo, reply_markup: { force_reply: true, selective: true },
  })
}
async function uiDemoCallback(q, api, db, chat) {
  if (!String(q?.data || '').startsWith('wdui:')) return false
  const answer = (message, alert = false) => api('answerCallbackQuery', { callback_query_id: q.id, text: message, show_alert: alert }).catch(() => {})
  try {
    const match = WD_UI_DEMO.exec(String(q.data || ''))
    if (!uiDemoEnabled() || !match || !UUID.test(match[2])) { await answer('Invalid test action', true); return true }
    const [, mode, userId, signature] = match
    const expected = uiDemoSignature(mode, userId)
    if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))) { await answer('Invalid test action', true); return true }
    if (String(q.message?.chat?.id) !== String(chat) || q.message?.from?.is_bot !== true ||
        !String(q.message?.text || q.message?.caption || '').includes('🧪 TEST') ||
        !await uiDemoAdmin(api, chat, q.from)) { await answer('Withdrawal test is restricted to group administrators', true); return true }
    const original = String(q.message.text || q.message.caption || '')
    if (['q','a','r'].includes(mode) && !original.includes('TEST ONLY — NO REAL PAYMENT')) { await answer('Not a test report', true); return true }
    if (mode === 's' && !original.includes('🧪 TEST PAYMENT REVIEW')) { await answer('Not a payment review', true); return true }
    if (mode === 'x' && !original.includes('🧪 TEST REJECTION REVIEW')) { await answer('Not a rejection review', true); return true }
    const messageId = q.message.message_id
    if (!Number.isSafeInteger(messageId)) { await answer('Invalid message', true); return true }
    await answer(mode === 'q' ? 'Opening test QR…' : 'Test mode only — no money moves')
    if (mode === 'q') {
      const p = await uiDemoProfile(db, userId)
      const qr = qrUrl(p.method)
      if (!qr) throw Error('Demo QR unavailable')
      await api('sendPhoto', { chat_id: chat, photo: qr,
        caption: '🧪 TEST QR ONLY — DO NOT TRANSFER\n' + clean(p.page.page_name) + ' · ' + clean(p.method.bank_name) + ' · ' + clean(p.method.account_name),
        reply_to_message_id: messageId })
    } else if (mode === 'a') {
      const p = await uiDemoProfile(db, userId)
      await uiDemoPrompt(api, chat, 'receipt', userId,
        '🧪 TEST APPROVE — NO REAL PAYMENT\n👤 ' + clean(p.page.page_name) + '\n💸 Demo amount: $15.00\n🏦 ' + clean(p.method.bank_name) + ' · ' + clean(p.method.account_name) +
        '\n\n📎 Step 1/3: Reply with a receipt photo, or type SKIP for UI testing.', messageId)
    } else if (mode === 'r') {
      await uiDemoPrompt(api, chat, 'reason', userId, '🧪 TEST REJECTION\nEnter the rejection reason. No real withdrawal will change.', messageId)
    } else if (mode === 's') {
      await uiDemoMessage(api, chat, '✅ TEST PAYMENT SUCCESS\nThis is a UI demonstration only.\nNo real transfer, balance update, or withdrawal mutation occurred.', messageId)
    } else if (mode === 'x') {
      await uiDemoMessage(api, chat, '✅ TEST REJECTION SUCCESS\nNo real withdrawal was rejected and no balance was changed.', messageId)
    } else if (mode === 'c') {
      await uiDemoMessage(api, chat, '🚫 Test cancelled. No payment or withdrawal status changed.', messageId)
    }
    return true
  } catch (error) {
    await answer('Test UI failed. Check Render logs.', true)
    console.error('WITHDRAWAL UI DEMO CALLBACK', String(error?.message || error).slice(0, 150))
    return true
  }
}
async function uiDemoReply(message, api, chat) {
  const source = String(message?.reply_to_message?.text || '')
  const match = WD_UI_REPLY.exec(source)
  if (!match) return false
  try {
    if (!uiDemoEnabled() || String(message.chat?.id) !== String(chat) || message.reply_to_message?.from?.is_bot !== true ||
        !await uiDemoAdmin(api, chat, message.from)) return true
    const [, step, userId] = match
    if (!UUID.test(userId)) return true
    const messageId = message.message_id
    if (step === 'receipt') {
      const image = Boolean(message.photo?.length || (message.document && /^image\//.test(message.document.mime_type || '')))
      const skip = String(message.text || '').trim().toUpperCase() === 'SKIP'
      if (!image && !skip) {
        await uiDemoPrompt(api, chat, 'receipt', userId, 'Please reply with a receipt image or SKIP.', messageId)
        return true
      }
      await uiDemoPrompt(api, chat, 'reference', userId,
        (image ? '📎 Receipt received for TEST (not saved).' : 'Receipt skipped for TEST.') +
        '\n\n✍ Step 2/3: Reply with a bank reference, or type SKIP.', messageId)
    } else if (step === 'reference') {
      const ref = clean(message.text, 120)
      if (!ref) { await uiDemoPrompt(api, chat, 'reference', userId, 'Enter a reference or SKIP.', messageId); return true }
      await uiDemoPrompt(api, chat, 'note', userId,
        '✍ Reference: ' + ref + '\n\n📝 Step 3/3: Reply with your note, or type SKIP.', messageId)
    } else if (step === 'note') {
      const note = clean(message.text, 500)
      if (!note) { await uiDemoPrompt(api, chat, 'note', userId, 'Enter a note or SKIP.', messageId); return true }
      await uiDemoMessage(api, chat,
        '🧪 TEST PAYMENT REVIEW\n💸 Demo amount: $15.00\n📝 Note: ' + note +
        '\n\nThis is only a Telegram UI test. Submit does not move money.', messageId,
        [[uiDemoButton('✅ Submit Test', 's', userId)], [uiDemoButton('Cancel', 'c', userId)]])
    } else if (step === 'reason') {
      const reason = clean(message.text, 500)
      if (!reason) { await uiDemoPrompt(api, chat, 'reason', userId, 'Enter a rejection reason.', messageId); return true }
      await uiDemoMessage(api, chat,
        '🧪 TEST REJECTION REVIEW\n⚠ Reason: ' + reason + '\nNo real withdrawal will be rejected.', messageId,
        [[uiDemoButton('Confirm Test Rejection', 'x', userId)], [uiDemoButton('Cancel', 'c', userId)]])
    }
    return true
  } catch (error) {
    console.error('WITHDRAWAL UI DEMO REPLY', String(error?.message || error).slice(0, 150))
    return true
  }
}

export const handleWithdrawalTelegramWebhook = createWithdrawalTelegramWebhook()

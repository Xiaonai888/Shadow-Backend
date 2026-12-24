import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function once(source, needle, replacement, label) {
  if (!source.includes(needle)) throw Error(`Integration anchor missing: ${label}; original code has changed, no files were edited.`)
  if (source.split(needle).length !== 2) throw Error(`Integration anchor not unique: ${label}`)
  return source.replace(needle, replacement)
}

export function patchAuthorStoreRoutes(source) {
  if (source.includes("import miniAppShell from '../telegramWithdrawal/miniAppShell.routes.js'")) {
    if (!source.includes("router.use('/telegram/withdrawal-miniapp', miniAppShell)")) throw Error('Partial withdrawal-miniapp route installation')
    return source
  }
  let code = once(source,
    "import authorStoreCustomDeliveryRoutes from './authorStoreCustomDelivery.routes.js'",
    "import authorStoreCustomDeliveryRoutes from './authorStoreCustomDelivery.routes.js'\nimport miniAppShell from '../telegramWithdrawal/miniAppShell.routes.js'",
    'author-store route import')
  code = once(code,
    "router.post(\n  '/telegram/withdrawal-webhook',",
    "router.use('/telegram/withdrawal-miniapp', miniAppShell)\nrouter.post(\n  '/telegram/withdrawal-webhook',",
    'author-store Mini App mount')
  return code
}

export function patchTelegramReport(source) {
  if (source.includes("import { withdrawalMiniAppActions } from '../telegramWithdrawal/reportActions.js'")) {
    if (!source.includes('const miniAppRows = withdrawalMiniAppActions(withdrawal)') || !source.includes('await deliverWithdrawalQr(api, chat, latest)')) throw Error('Partial Telegram withdrawal report installation')
    return source
  }
  let code = once(source,
    "import { supabase } from '../config/supabase.js'",
    "import { supabase } from '../config/supabase.js'\nimport { withdrawalMiniAppActions } from '../telegramWithdrawal/reportActions.js'\nimport { deliverWithdrawalQr } from '../telegramWithdrawal/qrDelivery.js'",
    'Telegram report imports')
  code = once(code,
    "return process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_ENABLED === 'true' && Boolean(webhookSecret())",
    "return (process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_ENABLED === 'true' || process.env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED === 'true') && Boolean(webhookSecret())",
    'native Telegram QR feature gate')
  const oldButtons = `  if (status === 'in_review') keyboard.push([action('✅ Approve', 'approve'), action('❌ Reject', 'reject')])
  if (status === 'approved') {
    keyboard.push([action('💳 Record Payment', 'payment')])
    if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) keyboard.push([action('❌ Reject', 'reject')])
  }`
  const newButtons = `  const miniAppRows = withdrawalMiniAppActions(withdrawal)
  if (miniAppRows !== null) {
    keyboard.push(...miniAppRows)
  } else {
    // Legacy mode remains available until the secured Telegram payment feature is enabled.
    if (status === 'in_review') keyboard.push([action('✅ Approve', 'approve'), action('❌ Reject', 'reject')])
    if (status === 'approved') {
      keyboard.push([action('💳 Record Payment', 'payment')])
      if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) keyboard.push([action('❌ Reject', 'reject')])
    }
  }`
  code = once(code, oldButtons, newButtons, 'report action buttons')
  const oldQR = `      const view = action === 'wdqr' ? buildWithdrawalQrView(latest) : null
      if (view) {
        try { await edit(view) }
        catch { await edit(buildWithdrawalQrView(latest, { withImage: false })) }
      } else {
        await edit(buildWithdrawalTelegramReport(latest, snapshot, { nativeQr: true }))
      }`
  const newQR = `      if (action === 'wdqr') {
        // Telegram Bot API supports sendPhoto, not rich_message in editMessageText.
        // Keep the original report intact; admins can long-press to save the photo.
        await deliverWithdrawalQr(api, chat, latest)
      } else {
        await edit(buildWithdrawalTelegramReport(latest, snapshot, { nativeQr: true }))
      }`
  code = once(code, oldQR, newQR, 'native QR photo handler')
  return code
}

// The demo is 100% read-only. Existing real payment/approval handlers are untouched.
const uiDemoHelpers = String.raw`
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
    [uiDemoButton('📷 View QR', 'q', userId)],
    [uiDemoButton('✅ Approve', 'a', userId), uiDemoButton('❌ Reject', 'r', userId)],
    [{ text: '🔗 Open Web Admin', url: ADMIN }],
  ]
  return { ...original, text: '🧪 TEST ONLY — NO REAL PAYMENT\n\n' + original.text, reply_markup: { inline_keyboard: keyboard } }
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
  const member = await api('getChatMember', { chat_id: chat, user_id: from.id })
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
        !String(q.message?.text || '').includes('🧪 TEST') ||
        !await uiDemoAdmin(api, chat, q.from)) { await answer('Withdrawal test is restricted to group administrators', true); return true }
    const original = String(q.message.text || '')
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
`

export function patchNativeDemo(source) {
  if (source.includes('export function buildWithdrawalUiTestReport(')) {
    if (!source.includes('await uiDemoCallback(q, api, db, getChat())') || !source.includes('await uiDemoReply(req.body.message, api, getChat())')) throw Error('Partial UI demo installation; no files edited')
    return source
  }
  let code = once(source,
    "import { timingSafeEqual } from 'node:crypto'",
    "import { createHmac, timingSafeEqual } from 'node:crypto'",
    'demo signature helper import')
  code = once(code,
    'export const handleWithdrawalTelegramWebhook = createWithdrawalTelegramWebhook()',
    uiDemoHelpers + '\nexport const handleWithdrawalTelegramWebhook = createWithdrawalTelegramWebhook()',
    'demo helpers')
  code = once(code,
    "    const q = req.body?.callback_query\n    if (!q || typeof q.id !== 'string') return res.sendStatus(200)",
    "    if (req.body?.message) {\n      if (await uiDemoReply(req.body.message, api, getChat())) return res.sendStatus(200)\n    }\n    const q = req.body?.callback_query\n    if (q?.data?.startsWith('wdui:')) {\n      await uiDemoCallback(q, api, db, getChat())\n      return res.sendStatus(200)\n    }\n    if (!q || typeof q.id !== 'string') return res.sendStatus(200)",
    'demo callback and reply hook')
  return code
}

export function install(root = process.cwd()) {
  const files = [
    ['src/routes/authorStore.routes.js', patchAuthorStoreRoutes],
    ['src/services/withdrawalTelegramReport.service.js', s => patchNativeDemo(patchTelegramReport(s))],
  ].map(([name, patch]) => {
    const pathname = resolve(root, name)
    const original = readFileSync(pathname, 'utf8')
    return { pathname, original, updated: patch(original) }
  })
  const changed = files.filter(x => x.original !== x.updated)
  if (!changed.length) return { changed: 0, files: [] }
  const written = []
  try {
    for (const f of changed) {
      const tmp = `${f.pathname}.telegram-withdrawal.tmp`
      writeFileSync(tmp, f.updated, { encoding: 'utf8', flag: 'wx' })
      renameSync(tmp, f.pathname)
      written.push(f)
    }
    return { changed: changed.length, files: changed.map(x => x.pathname) }
  } catch (e) {
    for (const f of written.reverse()) writeFileSync(f.pathname, f.original, 'utf8')
    for (const f of changed) { try { unlinkSync(`${f.pathname}.telegram-withdrawal.tmp`) } catch {} }
    throw e
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = install(resolve(process.argv[2] || process.cwd()))
    console.log(result.changed ? `Telegram withdrawal integration complete: ${result.files.join(', ')}` : 'Already integrated: no changes')
  } catch (error) {
    console.error(`WITHDRAWAL INTEGRATION ABORTED: ${error.message}`)
    process.exitCode = 1
  }
}

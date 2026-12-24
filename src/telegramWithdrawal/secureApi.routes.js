import express from 'express'
import jwt from 'jsonwebtoken'
import { createHmac } from 'node:crypto'
import { rateLimit } from 'express-rate-limit'
import { supabase } from '../config/supabase.js'
import { verifyWithdrawalRequestScope, requireWithdrawalMode } from './requestScope.js'
import { verifyAdminPasskeyPin, getAdminPasskeyPinStatus } from '../services/adminPasskeyPin.service.js'
import { getAdminMediaConfig } from '../services/adminMediaStorage.service.js'
import { updateAdminAuthorStoreWithdrawalStatus } from '../controllers/authorStore.controller.js'
import {
  recordAdminAuthorStoreTransfer,
  initAdminAuthorStoreReceipt,
  finalizeAdminAuthorStoreReceipt,
} from '../controllers/adminAuthorStoreWithdrawalWorkflow.controller.js'

const router = express.Router()
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const AUD = 'shadow-telegram-store-withdrawal'
const ISS = 'shadow-backend'
const TTL = 5 * 60
const bad = (status, code, message) => Object.assign(new Error(message), { status, code })
const text = (v, max = 150) => String(v ?? '').trim().slice(0, max)

// This is a second, explicitly scoped authentication channel. It never creates
// a normal Admin JWT or a persistent browser login. All values must be set in
// the server environment; Telegram group membership alone is never authority.
function configuration() {
  const token = text(process.env.TELEGRAM_WITHDRAWAL_BOT_TOKEN, 200)
  const chat = text(process.env.TELEGRAM_WITHDRAWAL_REPORT_CHAT_ID, 32)
  const telegramId = text(process.env.TELEGRAM_WITHDRAWAL_OWNER_TELEGRAM_ID, 32)
  const adminId = text(process.env.TELEGRAM_WITHDRAWAL_OWNER_ADMIN_ID, 160)
  const adminEmail = text(process.env.TELEGRAM_WITHDRAWAL_OWNER_ADMIN_EMAIL, 200).toLowerCase()
  if (process.env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED !== 'true' ||
      !/^\d+:[\w-]{25,}$/.test(token) || !/^-\d+$/.test(chat) ||
      !/^\d{4,20}$/.test(telegramId) || !adminId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) ||
      !process.env.JWT_SECRET) {
    throw bad(503, 'TELEGRAM_WITHDRAWAL_UNAVAILABLE', 'Telegram withdrawal payments are not configured')
  }
  return { token, chat, telegramId, adminId, adminEmail }
}
function grantKey() {
  return createHmac('sha256', process.env.JWT_SECRET).update(AUD).digest()
}
async function telegramMember(c, userId) {
  let response
  try {
    response = await fetch(`https://api.telegram.org/bot${c.token}/getChatMember`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: c.chat, user_id: userId }),
      signal: AbortSignal.timeout(8000),
    })
  } catch { throw bad(503, 'TELEGRAM_CHECK_UNAVAILABLE', 'Telegram administrator check unavailable') }
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.ok !== true || !['creator', 'administrator'].includes(body?.result?.status) ||
      String(body?.result?.user?.id || '') !== String(userId)) {
    throw bad(403, 'TELEGRAM_OPERATOR_DENIED', 'Withdrawal group administrator access required')
  }
}
function respondError(res, error) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 503
  if (status >= 500) console.error('TELEGRAM WITHDRAWAL API', error?.code || error?.name || 'UNEXPECTED')
  return res.status(status).json({ ok: false, code: error?.code || 'TELEGRAM_WITHDRAWAL_ERROR', message: status < 500 ? error.message : 'Unable to verify payment state. Check the request before retrying; never transfer money twice.' })
}
async function secure(req, res, next) {
  res.set('Cache-Control', 'private, no-store')
  try {
    if (!req.is('application/json') || !req.body || Array.isArray(req.body)) throw bad(415, 'JSON_REQUIRED', 'JSON request required')
    const c = configuration()
    const scope = verifyWithdrawalRequestScope(req.get('X-Telegram-Init-Data'), req.body, { botToken: c.token, maxAgeSeconds: 300 })
    if (String(scope.telegramUserId) !== c.telegramId || !UUID.test(scope.id)) throw bad(403, 'TELEGRAM_OPERATOR_DENIED', 'This Telegram account is not allowed to process payments')
    await telegramMember(c, scope.telegramUserId)
    req.withdrawalScope = scope
    req.withdrawalOperator = c
    req.admin = { id: c.adminId, admin_id: c.adminId, email: c.adminEmail, admin_email: c.adminEmail, role: 'owner' }
    return next()
  } catch (error) { return respondError(res, error) }
}
async function load(id) {
  const { data, error } = await supabase.from('author_store_withdrawal_requests').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) throw error
  if (!data) throw bad(404, 'WITHDRAWAL_NOT_FOUND', 'Withdrawal is not available')
  return data
}
function guarded(handler) {
  // The original controller returns an Express response. Capture it locally to
  // preserve every existing transfer/receipt/status validation and side effect.
  return async (req, res) => {
    let code = 200, output, sent = false
    const sink = {
      status(n) { code = n; return this },
      json(body) { output = body; sent = true; return this },
      set() { return this },
      sendStatus(n) { code = n; sent = true; return this },
    }
    await handler(req, sink)
    if (!sent) throw bad(503, 'CONTROLLER_NO_RESPONSE', 'Withdrawal operation did not finish')
    if (code < 200 || code >= 300 || output?.ok !== true) {
      throw bad(code, output?.code || 'WITHDRAWAL_ACTION_FAILED', output?.message || 'Withdrawal action failed')
    }
    return output
  }
}
const runStatus = guarded(updateAdminAuthorStoreWithdrawalStatus)
const runTransfer = guarded(recordAdminAuthorStoreTransfer)
const runInit = guarded(initAdminAuthorStoreReceipt)
const runFinalize = guarded(finalizeAdminAuthorStoreReceipt)
function controllerRequest(req, body) {
  return Object.assign(Object.create(req), { params: { ...req.params, withdrawalId: req.withdrawalScope.id }, body })
}
function onlyOpen(row) {
  if (!['in_review', 'approved', 'paid'].includes(row.status)) throw bad(409, 'WITHDRAWAL_CLOSED', 'Withdrawal has already been closed')
}
async function grantRequired(req, res, next) {
  try {
    const token = text(req.get('X-Telegram-Withdrawal-Access'), 4096)
    if (!token) throw bad(403, 'PASSKEY_REQUIRED', 'Enter the Owner Passkey')
    let claims
    try { claims = jwt.verify(token, grantKey(), { algorithms: ['HS256'], audience: AUD, issuer: ISS }) }
    catch { throw bad(403, 'PASSKEY_EXPIRED', 'Passkey approval expired; verify your Passkey again') }
    const scope = req.withdrawalScope
    const c = req.withdrawalOperator
    if (claims.v !== 1 || claims.id !== scope.id || claims.mode !== scope.mode ||
        String(claims.telegramId) !== String(scope.telegramUserId) || claims.owner !== c.adminId) {
      throw bad(403, 'PASSKEY_SCOPE_DENIED', 'Passkey approval does not match this withdrawal')
    }
    const status = await getAdminPasskeyPinStatus({ admin: req.admin })
    if (!status.is_enabled || !status.last_changed_at || status.last_changed_at !== claims.revision ||
        (status.locked_until && Date.parse(status.locked_until) > Date.now())) {
      throw bad(403, 'PASSKEY_REVOKED', 'Owner Passkey was changed or locked')
    }
    req.storyPayoutPageAccess = { owner: c.adminId, expiresAt: claims.exp * 1000 }
    return next()
  } catch (error) { return respondError(res, error) }
}
async function invoke(req, res, handler, body) {
  try { return res.status(200).json(await handler(controllerRequest(req, body))) }
  catch (error) { return respondError(res, error) }
}
router.use(rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }))
router.use(secure)
router.post('/context', async (req, res) => {
  try {
    const scope = req.withdrawalScope
    const row = await load(scope.id)
    onlyOpen(row)
    if (scope.mode === 'reject' && (row.status === 'paid' || row.paid_transaction_id || row.paid_at || row.paid_proof_url)) {
      throw bad(409, 'TRANSFER_ALREADY_RECORDED', 'This payment was already recorded. Rejection is disabled.')
    }
    const m = row.payment_method_snapshot || {}
    const { data: report, error } = await supabase.from('author_store_withdrawal_telegram_reports')
      .select('author_name,author_username').eq('withdrawal_id', scope.id).maybeSingle()
    if (error) throw error
    return res.json({ ok: true, withdrawal: {
      id: row.id, amount_usd: row.amount_usd, status: row.status,
      author_name: report?.author_name || 'Author Store', author_username: report?.author_username || '',
      bank_name: m.bank_name || '', account_name: m.account_name || '', account_number: m.account_number || '',
      qr_image_url: m.qr_image_url || '', requested_at: row.requested_at || row.created_at,
      receipt_saved: Boolean(row.paid_proof_url), transfer_recorded: Boolean(row.paid_transaction_id),
    } })
  } catch (error) { return respondError(res, error) }
})
router.post('/unlock', rateLimit({ windowMs: 5 * 60_000, limit: 6, standardHeaders: 'draft-8', legacyHeaders: false }), async (req, res) => {
  try {
    const pin = String(req.body?.passkey_pin || '')
    if (!/^\d{6}$/.test(pin)) throw bad(400, 'PASSKEY_REQUIRED', 'Enter your 6-digit Owner Passkey')
    const row = await load(req.withdrawalScope.id)
    onlyOpen(row)
    if (req.withdrawalScope.mode === 'reject' && (row.status === 'paid' || row.paid_transaction_id || row.paid_proof_url)) throw bad(409, 'TRANSFER_ALREADY_RECORDED', 'Payment already recorded')
    const verified = await verifyAdminPasskeyPin({ admin: req.admin, req, pin, purpose: 'telegram_author_store_withdrawal' })
    if (!verified.ok) return res.status(verified.status || 403).json(verified)
    const status = await getAdminPasskeyPinStatus({ admin: req.admin })
    if (!status.is_enabled || !status.last_changed_at) throw bad(403, 'PASSKEY_UNAVAILABLE', 'Passkey protection unavailable')
    const scope = req.withdrawalScope
    const access = jwt.sign({ v: 1, id: scope.id, mode: scope.mode, telegramId: scope.telegramUserId,
      owner: req.withdrawalOperator.adminId, revision: status.last_changed_at }, grantKey(),
    { algorithm: 'HS256', audience: AUD, issuer: ISS, expiresIn: TTL })
    return res.json({ ok: true, access_token: access, expires_in_seconds: TTL })
  } catch (error) { return respondError(res, error) }
})
router.post('/prepare', grantRequired, async (req, res) => {
  try {
    requireWithdrawalMode(req.withdrawalScope, 'approve')
    let row = await load(req.withdrawalScope.id)
    if (row.status === 'paid') return res.json({ ok: true, status: 'paid' })
    if (req.body?.transferred !== true) throw bad(400, 'TRANSFER_NOT_CONFIRMED', 'Confirm the bank transfer has already been completed')
    if (row.status === 'in_review') {
      await runStatus(controllerRequest(req, { status: 'approved', admin_note: '' }))
      row = await load(req.withdrawalScope.id)
    }
    if (row.status !== 'approved') throw bad(409, 'WITHDRAWAL_NOT_APPROVED', 'Cannot record a transfer for this withdrawal')
    const reference = text(req.body?.reference, 150)
    if (row.paid_transaction_id) {
      if (reference && row.paid_transaction_id !== reference && !row.paid_transaction_id.startsWith('SHADOW-INTERNAL-NO-BANK-REF:')) {
        throw bad(409, 'TRANSFER_REFERENCE_MISMATCH', 'A different transfer was already recorded. Do not transfer again.')
      }
    } else {
      if (req.body?.transferred !== true) throw bad(400, 'TRANSFER_NOT_CONFIRMED', 'Confirm the bank transfer has already been completed')
      await runTransfer(controllerRequest(req, { transfer_confirmed: true, transfer_reference: reference }))
      row = await load(req.withdrawalScope.id)
    }
    return res.json({ ok: true, status: row.status, transfer_recorded: Boolean(row.paid_transaction_id), receipt_saved: Boolean(row.paid_proof_url), transfer_reference: row.paid_transaction_id })
  } catch (error) { return respondError(res, error) }
})
router.post('/receipt/init', grantRequired, async (req, res) => {
  try {
    requireWithdrawalMode(req.withdrawalScope, 'approve')
    const body = { mime_type: req.body?.mime_type, file_size: req.body?.file_size }
    const result = await runInit(controllerRequest(req, body))
    if (result.upload_url) {
      // The browser may upload only to the existing private Admin R2 account.
      const origin = new URL(result.upload_url).origin
      if (origin !== `https://${getAdminMediaConfig().accountId}.r2.cloudflarestorage.com`) throw bad(503, 'UPLOAD_ORIGIN_MISMATCH', 'Receipt upload destination unavailable')
    }
    return res.json(result)
  } catch (error) { return respondError(res, error) }
})
router.post('/receipt/finalize', grantRequired, async (req, res) => {
  try {
    requireWithdrawalMode(req.withdrawalScope, 'approve')
    return res.json(await runFinalize(controllerRequest(req, {
      upload_token: req.body?.upload_token, original_file_name: req.body?.original_file_name,
    })))
  } catch (error) { return respondError(res, error) }
})
router.post('/confirm', grantRequired, async (req, res) => {
  try {
    requireWithdrawalMode(req.withdrawalScope, 'approve')
    const row = await load(req.withdrawalScope.id)
    if (row.status === 'paid') return res.json({ ok: true, status: 'paid', already_paid: true })
    if (row.status !== 'approved' || !row.paid_transaction_id || !row.paid_proof_url) throw bad(409, 'RECEIPT_REQUIRED', 'Save the receipt first. Do not transfer money again.')
    const pin = String(req.body?.passkey_pin || '')
    if (!/^\d{6}$/.test(pin)) throw bad(400, 'PASSKEY_REQUIRED', 'Enter your 6-digit Owner Passkey')
    const output = await runStatus(controllerRequest(req, {
      status: 'paid', admin_note: text(req.body?.note, 500), paid_transaction_id: row.paid_transaction_id,
      paid_proof_url: row.paid_proof_url, paid_amount_usd: row.amount_usd, passkey_pin: pin,
    }))
    return res.json({ ok: true, status: output.withdrawal?.status || 'paid' })
  } catch (error) { return respondError(res, error) }
})
router.post('/reject', grantRequired, async (req, res) => {
  try {
    requireWithdrawalMode(req.withdrawalScope, 'reject')
    const row = await load(req.withdrawalScope.id)
    if (!['in_review', 'approved'].includes(row.status) || row.paid_transaction_id || row.paid_proof_url || row.paid_at) {
      throw bad(409, 'TRANSFER_ALREADY_RECORDED', 'Payment already recorded or request closed. Rejection disabled.')
    }
    const reason = text(req.body?.reason, 1000)
    if (!reason) throw bad(400, 'REJECTION_REASON_REQUIRED', 'Enter the rejection reason')
    const output = await runStatus(controllerRequest(req, { status: 'rejected', reject_reason: reason }))
    return res.json({ ok: true, status: output.withdrawal?.status || 'rejected' })
  } catch (error) { return respondError(res, error) }
})
export default router

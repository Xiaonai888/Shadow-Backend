import { resolveRecordedWithdrawalReference } from './adminWithdrawalPaymentDetails.controller.js'
import { supabase } from '../config/supabase.js'
import {
  initStoreWithdrawalReceiptDirect,
  promoteStoreWithdrawalReceiptDirect,
  isDirectStoreReceiptPath,
  verifySavedStoreReceiptDirect,
  getSignedStoreReceiptUrl,
  deleteUncommittedStoreReceipt,
  cleanupStoreReceiptTemp,
} from '../services/storeWithdrawalReceiptDirect.service.js'

const BUCKET = 'author-payout-receipts'
const MAX_BYTES = 2 * 1024 * 1024
const ID_PATTERN = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const FORMATS = new Set(['image/png', 'image/jpeg', 'image/webp'])

function ownerAndId(req, res) {
  if (String(req.admin?.role || '').toLowerCase() !== 'owner') {
    res.status(403).json({ ok: false, message: 'Owner access is required' })
    return null
  }
  const id = String(req.params.withdrawalId || '').trim()
  if (!ID_PATTERN.test(id)) {
    res.status(400).json({ ok: false, message: 'Invalid withdrawal ID' })
    return null
  }
  return id
}

function legacyStoreReceiptPath(id, path) {
  const withdrawalId = String(id || '')
  if (!ID_PATTERN.test(withdrawalId)) return false
  const prefix = `store-withdrawals/${withdrawalId}/`
  const value = String(path || '')
  return value.toLowerCase().startsWith(prefix.toLowerCase()) &&
    /^[a-f\d-]{36}\.(png|jpg|webp)$/i.test(value.slice(prefix.length))
}

export function storeReceiptPath(id, path) {
  return isDirectStoreReceiptPath(id, path) || legacyStoreReceiptPath(id, path)
}

async function loadWithdrawal(id) {
  const { data, error } = await supabase.from('author_store_withdrawal_requests')
    .select('id,status,deleted_at,amount_usd,payment_method_id,payment_method_snapshot,paid_transaction_id,paid_proof_url,paid_at')
    .eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) throw error
  return data
}

// Compatibility name used by both transfer and paid-status controllers.
// Only the verified server-side grant may authorize a Store payout.
export async function verifyStoreOwnerPin(req, res, id) {
  const grant = req.storyPayoutPageAccess
  const owner = String(req.admin?.admin_id || '')
  if (String(req.admin?.role || '').toLowerCase() !== 'owner' || !owner ||
      !grant || grant.owner !== owner || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= Date.now()) {
    res.status(403).json({ ok: false, code: 'PAYOUT_PAGE_LOCKED', message: 'Unlock Withdrawal again' })
    return false
  }
  return true
}

export async function recordAdminAuthorStoreTransfer(req, res) {
  const id = ownerAndId(req, res)
  if (!id) return
  if (req.body?.transfer_confirmed !== true) {
    return res.status(400).json({ ok: false, message: 'Confirm the completed bank transfer first' })
  }
  try {
    if (!await verifyStoreOwnerPin(req, res, id)) return
    const reference = await resolveRecordedWithdrawalReference('store', id, req.body?.transfer_reference)
    const row = await loadWithdrawal(id)
    if (!row) return res.status(404).json({ ok: false, message: 'Withdrawal not found' })
    if (row.status !== 'approved' || row.paid_transaction_id || row.paid_proof_url || !row.payment_method_id || Number(row.amount_usd) < 10) {
      return res.status(409).json({ ok: false, code: 'TRANSFER_ALREADY_RECORDED_OR_INELIGIBLE', message: 'Transfer is already recorded or request is not approved. Check status; do not send money again.' })
    }
    let query = supabase.from('author_store_withdrawal_requests')
      .update({ paid_transaction_id: reference, updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'approved').is('deleted_at', null)
    query = row.paid_proof_url === null ? query.is('paid_proof_url', null) : query.eq('paid_proof_url', '')
    query = row.paid_transaction_id === null ? query.is('paid_transaction_id', null) : query.eq('paid_transaction_id', '')
    const { data: updated, error } = await query.select('id,paid_transaction_id').maybeSingle()
    if (error) throw error
    if (!updated) return res.status(409).json({ ok: false, message: 'Status changed; verify existing transfer before taking action. Never send money again without checking.' })
    res.set('Cache-Control', 'no-store')
    return res.status(200).json({ ok: true, transfer_reference: updated.paid_transaction_id })
  } catch (error) {
    if (error?.statusCode === 400) return res.status(400).json({ ok: false, message: error.message })
    console.error('AUTHOR STORE TRANSFER RECORD ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Unable to record transfer. Check the request before retrying; do not resend money.' })
  }
}

function receiptContext(req, res) {
  res.set('Cache-Control', 'private, no-store')
  const id = ownerAndId(req, res)
  if (!id) return null
  if (!req.is('application/json') || req.file || req.files || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(415).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'JSON direct upload required. Do not transfer again.' })
    return null
  }
  return { withdrawalId: id, adminId: String(req.admin?.admin_id || '') }
}

async function eligibleReceipt(id, res) {
  const row = await loadWithdrawal(id)
  if (!row) { res.status(404).json({ ok: false, message: 'Withdrawal not found' }); return null }
  if (row.status !== 'approved' || !row.paid_transaction_id) {
    res.status(409).json({ ok: false, message: 'Record the completed transfer before uploading a receipt. Do not transfer again.' })
    return null
  }
  if (row.paid_proof_url && !storeReceiptPath(id, row.paid_proof_url)) {
    res.status(409).json({ ok: false, message: 'A legacy receipt is already on this request; review it before proceeding' })
    return null
  }
  return row
}

function receiptFailure(res, error) {
  if (error?.statusCode >= 400 && error.statusCode < 500) return res.status(error.statusCode).json({ ok: false, message: error.message })
  console.error('DIRECT STORE WITHDRAWAL RECEIPT ERROR:', error?.code || error?.name || 'UNKNOWN')
  return res.status(error?.statusCode === 503 ? 503 : 500).json({ ok: false, message: 'Unable to save the receipt. Check the request; do not send money again.' })
}

export async function initAdminAuthorStoreReceipt(req, res) {
  const ctx = receiptContext(req, res)
  if (!ctx) return
  try {
    const row = await eligibleReceipt(ctx.withdrawalId, res)
    if (!row) return
    if (row.paid_proof_url) return res.status(200).json({ ok: true, receipt_path: row.paid_proof_url, already_saved: true })
    return res.status(201).json({ ok: true, ...initStoreWithdrawalReceiptDirect({ ...ctx, transferReference: row.paid_transaction_id, mimeType: req.body.mime_type, fileSize: req.body.file_size }) })
  } catch (error) { return receiptFailure(res, error) }
}

export async function finalizeAdminAuthorStoreReceipt(req, res) {
  const ctx = receiptContext(req, res)
  if (!ctx) return
  const id = ctx.withdrawalId
  try {
    const row = await eligibleReceipt(id, res)
    if (!row) return
    if (row.paid_proof_url) return res.status(200).json({ ok: true, receipt_path: row.paid_proof_url, already_saved: true })
    const originalName = String(req.body.original_file_name || '').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255)
    if (!originalName) return res.status(400).json({ ok: false, message: 'Receipt filename is required' })
    const args = { ...ctx, transferReference: row.paid_transaction_id, uploadToken: req.body.upload_token }
    const path = await promoteStoreWithdrawalReceiptDirect(args)
    let query = supabase.from('author_store_withdrawal_requests')
      .update({ paid_proof_url: path, paid_proof_file_name: originalName, updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'approved').eq('paid_transaction_id', row.paid_transaction_id).is('deleted_at', null)
    query = row.paid_proof_url === null ? query.is('paid_proof_url', null) : query.eq('paid_proof_url', '')
    const { data: saved, error: saveError } = await query.select('id,paid_proof_url').maybeSingle()
    // Do not delete the new private object on an ambiguous database failure.
    if (saveError) throw saveError
    if (!saved) {
      const current = await loadWithdrawal(id)
      if (current?.paid_proof_url !== path) await deleteUncommittedStoreReceipt(id, path).catch(() => {})
      if (storeReceiptPath(id, current?.paid_proof_url) && current.paid_transaction_id === row.paid_transaction_id && ['approved', 'paid'].includes(current.status)) {
        void cleanupStoreReceiptTemp(args).catch(() => {})
        return res.status(200).json({ ok: true, receipt_path: current.paid_proof_url, already_saved: true })
      }
      return res.status(409).json({ ok: false, message: 'Request changed. Verify its latest state; do not transfer money again.' })
    }
    void cleanupStoreReceiptTemp(args).catch(() => {})
    return res.status(201).json({ ok: true, receipt_path: saved.paid_proof_url })
  } catch (error) { return receiptFailure(res, error) }
}

export function uploadAdminAuthorStoreReceipt(req, res) {
  if (!ownerAndId(req, res)) return
  res.set('Cache-Control', 'private, no-store')
  return res.status(410).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Refresh the Admin Dashboard to upload directly to Cloudflare. Do not transfer again.' })
}

// Confirm Paid must verify the same recorded receipt, including older Supabase objects.
export async function verifySavedStoreWithdrawalReceipt(id, path, transferReference) {
  if (isDirectStoreReceiptPath(id, path)) return verifySavedStoreReceiptDirect(id, path, transferReference)
  if (!legacyStoreReceiptPath(id, path)) throw Object.assign(new Error('Invalid receipt path'), { statusCode: 400 })
  const { data: receipt, error } = await supabase.storage.from(BUCKET).download(path)
  if (error || !receipt || !FORMATS.has(receipt.type) || receipt.size < 100 || receipt.size > MAX_BYTES) {
    throw Object.assign(new Error('The saved bank receipt could not be verified'), { statusCode: 400 })
  }
}

// Owner-only read: new R2 receipts are bound to the recorded transfer;
// historical Supabase receipts remain available without moving their files.
export async function getAdminAuthorStoreReceipt(req, res) {
  const id = ownerAndId(req, res)
  if (!id) return
  res.set('Cache-Control', 'private, no-store')
  try {
    const row = await loadWithdrawal(id)
    if (!row) return res.status(404).json({ ok: false, message: 'Withdrawal not found' })
    if (!storeReceiptPath(id, row.paid_proof_url)) {
      return res.status(404).json({ ok: false, message: 'No uploaded receipt found' })
    }
    if (isDirectStoreReceiptPath(id, row.paid_proof_url)) {
      const receiptUrl = await getSignedStoreReceiptUrl(id, row.paid_proof_url, row.paid_transaction_id)
      return res.status(200).json({ ok: true, receipt_url: receiptUrl })
    }
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(row.paid_proof_url, 60)
    if (error || !data?.signedUrl) throw error || new Error('No signed URL')
    return res.status(200).json({ ok: true, receipt_url: data.signedUrl })
  } catch (error) {
    console.error('AUTHOR STORE RECEIPT LINK ERROR:', error?.code || error?.name || 'UNKNOWN')
    return res.status(503).json({ ok: false, message: 'Unable to open saved receipt' })
  }
}

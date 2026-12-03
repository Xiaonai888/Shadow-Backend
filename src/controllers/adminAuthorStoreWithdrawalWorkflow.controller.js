import { supabase } from '../config/supabase.js'
import { verifyAdminPasskeyPin } from '../services/adminPasskeyPin.service.js'
import {
  initStoreWithdrawalReceiptDirect,
  promoteStoreWithdrawalReceiptDirect,
  isDirectStoreWithdrawalReceiptPath,
  verifySavedStoreWithdrawalReceipt,
  deleteUncommittedStoreWithdrawalReceipt,
  cleanupStoreWithdrawalReceiptTemp,
  getStoreWithdrawalReceiptReadUrl,
} from '../services/adminStoreWithdrawalReceiptDirect.service.js'

const BUCKET = 'author-payout-receipts'
const ID_PATTERN = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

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

export function storeReceiptPath(id, path) {
  const withdrawalId = String(id || '')
  if (!ID_PATTERN.test(withdrawalId)) return false
  if (isDirectStoreWithdrawalReceiptPath(withdrawalId, path)) return true

  const prefix = `store-withdrawals/${withdrawalId}/`
  const value = String(path || '')

  return value.toLowerCase().startsWith(prefix.toLowerCase()) &&
    /^[a-f\d-]{36}\.(png|jpg|webp)$/i.test(value.slice(prefix.length))
}

export async function verifyStoreSavedReceipt(id, path) {
  if (!storeReceiptPath(id, path)) return false

  if (isDirectStoreWithdrawalReceiptPath(id, path)) {
    await verifySavedStoreWithdrawalReceipt(id, path)
    return true
  }

  // Old receipts remain read-only in Supabase Storage.
  const { data: receipt, error } = await supabase.storage
    .from(BUCKET)
    .download(path)

  return !error &&
    !!receipt &&
    ['image/png', 'image/jpeg', 'image/webp'].includes(receipt.type) &&
    receipt.size >= 100 &&
    receipt.size <= 2 * 1024 * 1024
}
async function loadWithdrawal(id) {
  const { data, error } = await supabase.from('author_store_withdrawal_requests')
    .select('id,status,deleted_at,amount_usd,payment_method_id,payment_method_snapshot,paid_transaction_id,paid_proof_url,paid_at')
    .eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) throw error
  return data
}

export async function verifyStoreOwnerPin(req, res, id) {
  const pin = String(req.body?.passkey_pin || '').trim()
  if (!/^\d{6}$/.test(pin)) {
    res.status(400).json({ ok: false, message: 'Enter your six-digit Owner Passkey' })
    return false
  }
  const result = await verifyAdminPasskeyPin({ admin: req.admin, req, pin, purpose: `author_store_withdrawal:${id}` })
  if (!result.ok) {
    res.status(result.status || 403).json(result)
    return false
  }
  return true
}

export async function recordAdminAuthorStoreTransfer(req, res) {
  const id = ownerAndId(req, res)
  if (!id) return
  const reference = String(req.body?.transfer_reference || '').trim()
  if (req.body?.transfer_confirmed !== true || reference.length < 4 || reference.length > 120) {
    return res.status(400).json({ ok: false, message: 'Confirm the completed bank transfer and enter its 4–120 character reference' })
  }
  try {
    const row = await loadWithdrawal(id)
    if (!row) return res.status(404).json({ ok: false, message: 'Withdrawal not found' })
    if (row.status !== 'approved' || row.paid_transaction_id || row.paid_proof_url || !row.payment_method_id || Number(row.amount_usd) < 10) {
      return res.status(409).json({ ok: false, code: 'TRANSFER_ALREADY_RECORDED_OR_INELIGIBLE', message: 'Transfer is already recorded or request is not approved. Check status; do not send money again.' })
    }
    if (!await verifyStoreOwnerPin(req, res, id)) return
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
    console.error('AUTHOR STORE TRANSFER RECORD ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Unable to record transfer. Check the request before retrying; do not resend money.' })
  }
}



function receiptContext(req, res) {
  res.set('Cache-Control', 'private, no-store')
  const withdrawalId = ownerAndId(req, res)
  if (!withdrawalId) return null

  const adminId = String(req.admin?.admin_id || req.admin?.id || '')

  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(adminId)) {
    res.status(403).json({
      ok: false,
      message: 'Invalid owner session'
    })
    return null
  }

  return { withdrawalId, adminId }
}

async function eligibleReceipt(id, res) {
  const row = await loadWithdrawal(id)

  if (!row) {
    res.status(404).json({
      ok: false,
      message: 'Withdrawal not found'
    })
    return null
  }

  if (row.status !== 'approved' || !row.paid_transaction_id) {
    res.status(409).json({
      ok: false,
      message: 'Record the completed transfer first. Do not transfer again.'
    })
    return null
  }

  if (row.paid_proof_url && !storeReceiptPath(id, row.paid_proof_url)) {
    res.status(409).json({
      ok: false,
      message: 'A legacy receipt is already on this request; review it before proceeding'
    })
    return null
  }

  return row
}

function receiptFailure(res, error) {
  const status = Number(error?.statusCode)

  if ([400, 403, 404, 409, 413, 415, 503].includes(status)) {
    return res.status(status).json({
      ok: false,
      message: error.message
    })
  }

  console.error(
    'AUTHOR STORE DIRECT RECEIPT ERROR:',
    error?.name || 'Error',
    error?.code || ''
  )

  return res.status(503).json({
    ok: false,
    message: 'Unable to save the receipt. Check the request; do not send money again.'
  })
}

export async function initAdminAuthorStoreReceipt(req, res) {
  const ctx = receiptContext(req, res)
  if (!ctx) return

  try {
    const row = await eligibleReceipt(ctx.withdrawalId, res)
    if (!row) return

    if (row.paid_proof_url) {
      return res.json({
        ok: true,
        receipt_path: row.paid_proof_url,
        already_saved: true
      })
    }

    return res.status(201).json({
      ok: true,
      ...initStoreWithdrawalReceiptDirect({
        ...ctx,
        mimeType: req.body?.mime_type,
        fileSize: req.body?.file_size,
        fileName: req.body?.file_name
      })
    })
  } catch (error) {
    return receiptFailure(res, error)
  }
}

export async function finalizeAdminAuthorStoreReceipt(req, res) {
  const ctx = receiptContext(req, res)
  if (!ctx) return

  const id = ctx.withdrawalId
  const args = {
    ...ctx,
    uploadToken: req.body?.upload_token
  }

  try {
    const row = await eligibleReceipt(id, res)
    if (!row) return

    if (row.paid_proof_url) {
      return res.json({
        ok: true,
        receipt_path: row.paid_proof_url,
        already_saved: true
      })
    }

    const {
      receiptPath: path,
      fileName
    } = await promoteStoreWithdrawalReceiptDirect(args)

    let query = supabase
      .from('author_store_withdrawal_requests')
      .update({
        paid_proof_url: path,
        paid_proof_file_name: fileName,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .eq('status', 'approved')
      .eq('paid_transaction_id', row.paid_transaction_id)
      .is('deleted_at', null)

    query = row.paid_proof_url === null
      ? query.is('paid_proof_url', null)
      : query.eq('paid_proof_url', '')

    const { data: saved, error } = await query
      .select('id,paid_proof_url')
      .maybeSingle()

    // Do not delete a possibly committed receipt
    // on ambiguous database failure.
    if (error) throw error

    if (!saved) {
      const current = await loadWithdrawal(id)

      if (current && current.paid_proof_url !== path) {
        await deleteUncommittedStoreWithdrawalReceipt(
          id,
          path
        ).catch(() => {})
      }

      if (storeReceiptPath(id, current?.paid_proof_url)) {
        void cleanupStoreWithdrawalReceiptTemp(args).catch(() => {})

        return res.json({
          ok: true,
          receipt_path: current.paid_proof_url,
          already_saved: true
        })
      }

      return res.status(409).json({
        ok: false,
        message: 'Request changed. Verify its latest state; do not transfer money again.'
      })
    }

    void cleanupStoreWithdrawalReceiptTemp(args).catch(() => {})

    return res.status(201).json({
      ok: true,
      receipt_path: saved.paid_proof_url
    })
  } catch (error) {
    return receiptFailure(res, error)
  }
}

export function uploadAdminAuthorStoreReceipt(req, res) {
  if (!ownerAndId(req, res)) return

  return res.status(410).json({
    ok: false,
    code: 'LEGACY_MEDIA_UPLOAD_DISABLED',
    message: 'Refresh the application to upload receipts directly to Cloudflare.'
  })
}

export async function getAdminAuthorStoreReceipt(req, res) {
  const id = ownerAndId(req, res)
  if (!id) return

  res.set('Cache-Control', 'private, no-store')

  try {
    const row = await loadWithdrawal(id)

    if (!row) {
      return res.status(404).json({
        ok: false,
        message: 'Withdrawal not found'
      })
    }

    if (!storeReceiptPath(id, row.paid_proof_url)) {
      return res.status(404).json({
        ok: false,
        message: 'No uploaded receipt found'
      })
    }

    if (isDirectStoreWithdrawalReceiptPath(id, row.paid_proof_url)) {
      return res.json({
        ok: true,
        receipt_url: await getStoreWithdrawalReceiptReadUrl(
          id,
          row.paid_proof_url
        )
      })
    }

    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(row.paid_proof_url, 60)

    if (error || !data?.signedUrl) {
      throw error || new Error('No signed URL')
    }

    return res.json({
      ok: true,
      receipt_url: data.signedUrl
    })
  } catch (error) {
    console.error(
      'AUTHOR STORE RECEIPT LINK ERROR:',
      error?.name || 'Error'
    )

    return res.status(503).json({
      ok: false,
      message: 'Unable to open saved receipt'
    })
  }
}


export async function getAdminAuthorStoreReceipt(req, res) {
  const id = ownerAndId(req, res)
  if (!id) return
  try {
    const row = await loadWithdrawal(id)
    if (!row) return res.status(404).json({ ok: false, message: 'Withdrawal not found' })
    if (!storeReceiptPath(id, row.paid_proof_url)) return res.status(404).json({ ok: false, message: 'No uploaded receipt found' })
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(row.paid_proof_url, 60)
    if (error || !data?.signedUrl) throw error || new Error('No signed URL')
    res.set('Cache-Control', 'private, no-store')
    return res.status(200).json({ ok: true, receipt_url: data.signedUrl })
  } catch (error) {
    console.error('AUTHOR STORE RECEIPT LINK ERROR:', error)
    return res.status(500).json({ ok: false, message: 'Unable to open saved receipt' })
  }
}

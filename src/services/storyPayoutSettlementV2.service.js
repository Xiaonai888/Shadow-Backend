// New service only. No routes are mounted by adding this file.
// The caller MUST have verified Owner + payout-scoped Passkey session and transfer confirmation.
import { supabase } from '../config/supabase.js'
import { isDirectPayoutReceiptPath, verifySavedPayoutReceipt } from './adminStoryPayoutReceiptDirect.service.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ADMIN = /^[a-zA-Z0-9_-]{4,128}$/
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode })

export async function syncSavedStoryBankQrV2(authorId) {
  const id = String(authorId || '').trim()
  if (!UUID.test(id)) throw fail(400, 'Invalid author ID')
  const { data, error } = await supabase.rpc('sync_pending_story_bank_qr_v2', { p_author_id: id })
  if (error) throw error
  if (data?.ok !== true) throw fail(503, 'Unable to sync pending payout')
  return data
}

export async function settleVerifiedStoryPayoutV2({ payoutId, receiptPath, transferReference, adminId, note = '', transferConfirmed }) {
  const id = String(payoutId || '').trim().toLowerCase()
  const path = String(receiptPath || '').trim()
  const reference = String(transferReference || '').trim()
  const owner = String(adminId || '').trim()
  const message = String(note || '').trim()
  if (transferConfirmed !== true) throw fail(400, 'Confirm the completed bank transfer first')
  if (!UUID.test(id) || !ADMIN.test(owner) || !isDirectPayoutReceiptPath(id, path)) throw fail(400, 'Invalid payout or private receipt')
  if (reference.length < 4 || reference.length > 120 || message.length > 500) throw fail(400, 'Invalid transfer reference or note')
  // Existing private R2 service checks size, MIME, header and payout metadata; only a tiny ranged read.
  await verifySavedPayoutReceipt(id, path)
  const { data, error } = await supabase.rpc('confirm_story_payout_r2_v2', {
    p_payout_id: id, p_receipt_path: path, p_reference: reference, p_admin_id: owner, p_note: message,
  })
  if (error) throw error
  if (data?.ok !== true || data.payout_id !== id || !Number.isFinite(Number(data.settled_usd)) || Number(data.settled_usd) < 10 || !Number.isInteger(Number(data.earning_rows_paid)) || Number(data.earning_rows_paid) < 1 || !data.paid_at) {
    throw fail(503, 'Settlement result uncertain. Check payout status before retrying; do not transfer again.')
  }
  return data
}

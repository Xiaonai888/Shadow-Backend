import { supabase } from '../../config/supabase.js'
import { bodyObject, choice, failure, invalid, userId, uuid } from './policy.js'
import { relationshipRpc } from './rpc.js'

export const purchaseEnabled = (env = process.env) => env.CHARACTER_RELATIONSHIP_PURCHASE_ENABLED === 'true'
const unconfirmed = () => failure('CR_PURCHASE_UNCONFIRMED', 'Purchase not confirmed. Retry using the same request ID.', 503)
export function purchaseArgs(input) {
  const b = bodyObject(input)
  const kind = choice(b.kind, ['structure', 'member'])
  const structureId = uuid(b.structure_id, true)
  if ((kind === 'structure' && structureId !== null) || (kind === 'member' && structureId === null)) throw invalid()
  const price = kind === 'structure' ? 10 : 1
  if (b.expected_price !== price) throw failure('CR_PRICE_CHANGED', 'Slot price changed. Refresh and confirm again.', 409)
  return { p_request_id: uuid(b.request_id), p_kind: kind, p_structure_id: structureId, p_expected_price: price }
}
export async function purchaseSlot(user, input) {
  userId(user)
  const args = purchaseArgs(input)
  if (!purchaseEnabled()) throw failure('CR_PURCHASE_DISABLED', 'Relationship slot purchases are not enabled yet.', 503)
  let receipt
  try { receipt = await relationshipRpc('cr_purchase_slot_v1', user, args) }
  catch (error) { if (error?.statusCode >= 500) throw unconfirmed(); throw error }
  if (receipt.kind !== args.p_kind || receipt.structure_id !== args.p_structure_id || receipt.price !== args.p_expected_price ||
      !Number.isSafeInteger(receipt.balance_after) || receipt.balance_after < 0 ||
      !Number.isSafeInteger(receipt.purchased_slots_after) || receipt.purchased_slots_after < 1 || receipt.purchased_slots_after > 9900 ||
      typeof receipt.replayed !== 'boolean') throw unconfirmed()
  try { uuid(receipt.purchase_id) } catch { throw unconfirmed() }
  return { ok: true, purchase_id: receipt.purchase_id, kind: receipt.kind, structure_id: receipt.structure_id,
    price: receipt.price, balance_after: receipt.balance_after, purchased_slots_after: receipt.purchased_slots_after, replayed: receipt.replayed }
}
// Only needed for the explicit confirmation screen; not queried for each list or graph.
export async function purchaseInfo(user) {
  const owner = userId(user)
  const { data, error } = await supabase.from('user_wallets').select('diamond_balance').eq('user_id', owner).maybeSingle()
  const balance = Number(data?.diamond_balance)
  if (error || data?.diamond_balance == null || !Number.isSafeInteger(balance) || balance < 0) throw failure('CR_WALLET_UNAVAILABLE', 'Reader Wallet is unavailable.', 503)
  return { ok: true, diamond_balance: balance, purchase_enabled: purchaseEnabled(), structure_price: 10, member_price: 1 }
}

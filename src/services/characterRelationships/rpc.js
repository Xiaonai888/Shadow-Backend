import { supabase } from '../../config/supabase.js'
import { failure, userId } from './policy.js'
const codes = {
  CR_LOGIN_REQUIRED: [401, 'Please sign in.'],
  CR_AUTHOR_REQUIRED: [403, 'An active author page is required.'],
  CR_NOT_FOUND: [404, 'Relationship or character not found.'],
  CR_ACCOUNT_CONFLICT: [409, 'Account conflict. Contact support.'],
  CR_QUOTA_FULL: [409, 'No available slots.'],
  CR_REVISION_CONFLICT: [409, 'Structure changed. Refresh before retrying.'],
  CR_CHARACTER_UNAVAILABLE: [409, 'Character is unavailable.'],
  CR_DUPLICATE_MEMBER: [409, 'Character is already in this structure.'],
  CR_DUPLICATE_CONNECTION: [409, 'Connection already exists.'],
  CR_DUPLICATE_LABEL: [409, 'Relationship label already exists.'],
  CR_LAYOUT_CONFLICT: [409, 'Connection or move conflicts with the structure levels.'],
  CR_LEVEL_LIMIT: [409, 'Maximum level reached.'],
  CR_CONNECTION_LIMIT: [409, 'Connection limit reached.'],
  CR_LABEL_LIMIT: [409, 'Relationship label limit reached.'],
  CR_SLOT_LIMIT: [409, 'Maximum slot limit reached.'],
  CR_FREE_SLOT_AVAILABLE: [409, 'A free slot is still available.'],
  CR_PRICE_CHANGED: [409, 'Price changed. Refresh and confirm again.'],
  CR_REQUEST_CONFLICT: [409, 'Request ID was already used.'],
  INSUFFICIENT_DIAMONDS: [402, 'Not enough diamonds in your Reader Wallet.'],
  CR_WALLET_UNAVAILABLE: [503, 'Reader Wallet is unavailable.'],
  CR_INVALID_ACTION: [400, 'Invalid action.'],
  CR_INVALID_REQUEST: [400, 'Invalid request ID.'],
  CR_INVALID_PAYLOAD: [400, 'Invalid relationship data.'],
  CR_INVALID_SEARCH: [400, 'Invalid search.'],
  CR_INVALID_CONNECTION: [400, 'Invalid connection.'],
  CR_ANCHOR_REQUIRED: [400, 'Choose an existing member to connect to.'],
  CR_INVALID_PURCHASE: [400, 'Invalid purchase.'],
}
const allowed = new Set(['cr_structures_v1','cr_members_v1','cr_search_characters_v1','cr_labels_v1','cr_purchase_slot_v1','cr_reader_maps_v1','cr_graph_v1','cr_move_branch_v1'])
export const unavailable = () => failure('CR_SERVICE_UNAVAILABLE', 'Relationship request could not be confirmed. Refresh before retrying.', 503)
// Only callers using fixed RPC names and explicitly validated arguments may call this helper.
export async function relationshipRpc(name, authenticatedUserId, args = {}) {
  const owner = userId(authenticatedUserId)
  if (!allowed.has(name)) throw unavailable()
  let result
  try { result = await supabase.rpc(name, { ...args, p_user_id: owner }) }
  catch { throw unavailable() }
  if (result.error) {
    const known = Object.hasOwn(codes, result.error.message) ? codes[result.error.message] : null
    if (known) throw failure(result.error.message, known[1], known[0])
    console.error('[character-relationships]', name, result.error.code || 'UNKNOWN')
    throw unavailable()
  }
  if (result.data?.ok !== true) throw unavailable()
  return result.data
}
export function boundedItems(result, max) {
  if (!Array.isArray(result.items) || result.items.length > max) throw unavailable()
  return result.items
}

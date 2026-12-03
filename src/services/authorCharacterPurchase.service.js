import { supabase } from '../config/supabase.js'
import { characterError } from './authorCharacterValidation.service.js'
import { CHARACTER_SLOT_DIAMONDS, characterPurchaseEnabled, normalizeCharacterSlotPurchase } from './authorCharacterPurchasePolicy.service.js'
const errors = Object.freeze({
  CHARACTER_INVALID_PURCHASE:[400,'Invalid slot purchase.'],
  CHARACTER_PRICE_CHANGED:[409,'Slot price changed. Refresh and try again.'],
  CHARACTER_AUTHOR_REQUIRED:[403,'An active author page is required.'],
  CHARACTER_ACCOUNT_CONFLICT:[409,'Author or wallet account conflict. Contact support.'],
  CHARACTER_REQUEST_CONFLICT:[409,'This request ID was already used for a different purchase.'],
  CHARACTER_SLOT_LIMIT:[409,'Maximum purchased slot limit reached.'],
  INSUFFICIENT_DIAMONDS:[402,'Not enough diamonds in your Reader Wallet.'],
})
function requireUserId(userId) { if (!userId) throw characterError('LOGIN_REQUIRED','Please sign in.',401); return String(userId) }
export async function purchaseCharacterSlots(userId,body) {
  const owner = requireUserId(userId)
  if (!characterPurchaseEnabled()) throw characterError('CHARACTER_PURCHASE_NOT_READY','Character slot purchases are not enabled yet.',503)
  const args = normalizeCharacterSlotPurchase(body)
  const { data,error } = await supabase.rpc('author_character_purchase_slots_v1',{ p_user_id:owner,...args })
  if (error) {
    const known = Object.hasOwn(errors,error.message) ? errors[error.message] : null
    if (known) throw characterError(error.message,known[1],known[0])
    console.error('[character-slot-purchase]',error.code||'UNKNOWN')
    throw characterError('CHARACTER_PURCHASE_UNCONFIRMED','Purchase could not be confirmed. Retry with the same request ID.',503)
  }
  if (data?.ok !== true || !data.purchase_id || data.quantity !== args.p_quantity || data.unit_price_diamonds !== CHARACTER_SLOT_DIAMONDS || data.total_diamonds !== args.p_quantity*CHARACTER_SLOT_DIAMONDS) throw characterError('CHARACTER_PURCHASE_UNCONFIRMED','Purchase could not be confirmed. Retry with the same request ID.',503)
  return data
}
// Merge into the existing owner-only list response at integration time.
export async function getCharacterPurchaseInfo(userId) {
  const owner = requireUserId(userId)
  const {data,error} = await supabase.from('user_wallets').select('diamond_balance').eq('user_id',owner).maybeSingle()
  if (error) throw characterError('CHARACTER_WALLET_UNAVAILABLE','Reader Wallet is temporarily unavailable.',503)
  const balance = Number(data?.diamond_balance ?? 0)
  if (!Number.isSafeInteger(balance) || balance < 0) throw characterError('CHARACTER_WALLET_UNAVAILABLE','Reader Wallet is temporarily unavailable.',503)
  return { unit_price_diamonds:CHARACTER_SLOT_DIAMONDS, diamond_balance:balance, purchase_enabled:characterPurchaseEnabled() }
}

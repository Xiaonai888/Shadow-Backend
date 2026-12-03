import { characterError, characterUuid } from './authorCharacterValidation.service.js'
export const CHARACTER_SLOT_DIAMONDS = 10
export const CHARACTER_PURCHASE_MAX_QUANTITY = 1000
export function normalizeCharacterSlotPurchase(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw characterError('CHARACTER_INVALID_PURCHASE','Invalid slot purchase.')
  const { quantity, request_id, expected_unit_price_diamonds } = body
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > CHARACTER_PURCHASE_MAX_QUANTITY) throw characterError('CHARACTER_INVALID_PURCHASE','Choose between 1 and 1000 slots.')
  if (expected_unit_price_diamonds !== CHARACTER_SLOT_DIAMONDS) throw characterError('CHARACTER_PRICE_CHANGED','Each slot costs 10 diamonds. Refresh and try again.',409)
  return { p_quantity:quantity, p_request_id:characterUuid(request_id), p_expected_unit_price_diamonds:CHARACTER_SLOT_DIAMONDS }
}
export function characterPurchaseEnabled(env = process.env) { return env.AUTHOR_CHARACTER_SLOT_PURCHASE_ENABLED === 'true' }

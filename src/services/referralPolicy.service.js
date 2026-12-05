// Shadow Referral V1. Server-only validation; never accept identity/rate/profile from HTTP body.
export const REFERRAL_PAGE_SIZE = 10
export const REFERRAL_MIN_WITHDRAWAL_USD = '10.00'
export const REFERRAL_COMMISSION_BPS = 1000
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export class ReferralError extends Error {
  constructor(code, status = 400) { super(code); this.name = 'ReferralError'; this.code = code; this.status = status }
}
export function requireUuid(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new ReferralError('REFERRAL_INVALID_ID')
  return value.toLowerCase()
}
export function pageNumber(value = 1) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^[1-9]\d{0,5}$|^1000000$/.test(String(value))) throw new ReferralError('REFERRAL_INVALID_PAGE')
  return Number(value)
}
export function referralCode(value) {
  if (typeof value !== 'string' || !/^[A-Z0-9]{8,32}$/.test(value.trim().toUpperCase())) throw new ReferralError('REFERRAL_CODE_INVALID')
  return value.trim().toUpperCase()
}
export function requestKey(value) { return requireUuid(value) }
// Use fixed-point strings / BigInt. Never calculate a financial amount using float.
function scaled(value, whole, fraction, code) {
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  if (typeof s !== 'string' || !new RegExp(`^(0|[1-9]\\d{0,${whole-1}})(?:\\.(\\d{1,${fraction}}))?$`).test(s)) throw new ReferralError(code)
  const [a,b=''] = s.split('.')
  const n = BigInt(a) * 10n ** BigInt(fraction) + BigInt(b.padEnd(fraction,'0') || '0')
  return { n, text: `${a}.${b.padEnd(fraction,'0')}` }
}
export function diamondAmount(value) {
  const v = scaled(value,16,8,'REFERRAL_INVALID_DIAMONDS')
  if (v.n <= 0n) throw new ReferralError('REFERRAL_INVALID_DIAMONDS')
  return v
}
export function transferAmount(value) {
  const v = diamondAmount(value)
  if (v.n % 100000000n !== 0n) throw new ReferralError('REFERRAL_TRANSFER_WHOLE_DIAMONDS_REQUIRED')
  return v.text.split('.')[0]
}
export function withdrawalQuote(diamonds, usdPerDiamond) {
  const d = diamondAmount(diamonds)
  const r = scaled(usdPerDiamond,12,12,'REFERRAL_INVALID_CONVERSION_RATE')
  if (r.n <= 0n) throw new ReferralError('REFERRAL_INVALID_CONVERSION_RATE',503)
  const product = d.n * r.n
  const divisor = 10n ** 18n // 8 + 12 decimal places minus 2 for cents
  if (product < 1000n * divisor) throw new ReferralError('REFERRAL_MINIMUM_WITHDRAWAL_10_USD')
  if (product % divisor !== 0n) throw new ReferralError('REFERRAL_WITHDRAWAL_EXACT_CENTS_REQUIRED')
  const cents = product / divisor
  if (cents >= 10n ** 14n) throw new ReferralError('REFERRAL_WITHDRAWAL_AMOUNT_TOO_LARGE')
  return { diamonds:d.text, usdPerDiamond:r.text, amountUsd:`${cents/100n}.${String(cents%100n).padStart(2,'0')}` }
}
export function historyKind(value = null) {
  const kinds = ['commission','commission_reversal','transfer','withdrawal_reserve','withdrawal_release','withdrawal_paid']
  if (value !== null && !kinds.includes(value)) throw new ReferralError('REFERRAL_INVALID_HISTORY_KIND')
  return value
}
export function withdrawalStatus(value = 'open') {
  if (!['open','all','pending','processing','completed','rejected','cancelled'].includes(value)) throw new ReferralError('REFERRAL_INVALID_STATUS')
  return value
}
export function requireReady(ready) {
  if (ready !== true) throw new ReferralError('REFERRAL_NOT_READY',503)
}
export async function verifiedActor(authenticate, context) {
  if (typeof authenticate !== 'function') throw new ReferralError('REFERRAL_NOT_READY',503)
  const principal = await authenticate(context) // verified session adapter, not req.body
  if (!principal || principal.authorized !== true) throw new ReferralError('REFERRAL_UNAUTHORIZED',401)
  return requireUuid(principal.userId)
}
export function paged(rows, page) {
  if (!Array.isArray(rows) || rows.length > REFERRAL_PAGE_SIZE) throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return { items:rows, page, pageSize:REFERRAL_PAGE_SIZE, hasPrevious:page>1, mayHaveNext:rows.length===REFERRAL_PAGE_SIZE }
}
// Only recognized application errors may be returned to clients. Never leak raw database errors.
export function publicReferralError(error) {
  if (error instanceof ReferralError) return { status:error.status, code:error.code }
  const code = error?.message
  const known = {
    REFERRAL_DISABLED:503, REFERRAL_CODE_INVALID:400, REFERRAL_SELF_BIND:400,
    REFERRAL_ALREADY_BOUND:409, REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE:409,
    REFERRAL_WITHDRAWAL_ALREADY_OPEN:409, REFERRAL_MINIMUM_WITHDRAWAL_10_USD:400,
    REFERRAL_WITHDRAWAL_EXACT_CENTS_REQUIRED:400, REFERRAL_WITHDRAWAL_REPLAY_MISMATCH:409,
    REFERRAL_WITHDRAWAL_NOT_FOUND:404, REFERRAL_WITHDRAWAL_INVALID_TRANSITION:409,
    REFERRAL_PAYMENT_REPLAY_MISMATCH:409, REFERRAL_PAYMENT_REFERENCE_REQUIRED:400,
  }
  return Object.hasOwn(known,code) ? { status:known[code],code } : {status:500,code:'REFERRAL_OPERATION_FAILED'}
}

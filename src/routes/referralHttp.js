import { ReferralError, publicReferralError } from '../services/referralPolicy.service.js'

// Only declared input fields are accepted. Identity, exchange rate and bank
// profile are resolved in the trusted service adapters, never from reader input.
export function bodyFields(req, allowed, required = []) {
  const b = req.body
  if (!b || typeof b !== 'object' || Array.isArray(b) || ![Object.prototype, null].includes(Object.getPrototypeOf(b))) throw new ReferralError('REFERRAL_INVALID_BODY')
  if (Object.keys(b).some(k => !allowed.includes(k)) || required.some(k => !Object.hasOwn(b,k))) throw new ReferralError('REFERRAL_INVALID_BODY')
  return b
}
export function queryFields(req, allowed = []) {
  const q = req.query ?? {}
  if (Object.keys(q).some(k => !allowed.includes(k) || typeof q[k] !== 'string')) throw new ReferralError('REFERRAL_INVALID_QUERY')
  return q
}
export function sendReferralError(res, error) {
  const {status,code} = publicReferralError(error)
  return res.status(status).json({ok:false,code})
}
// Compatible with Express 4/5; asynchronous errors never leak DB diagnostics.
export const referralHandler = fn => async (req,res) => {
  res.set('Cache-Control','private, no-store')
  try { return res.status(200).json({ok:true,data:await fn(req)}) }
  catch (error) { return sendReferralError(res,error) }
}
export function requireMethods(service,names) {
  if (!service || names.some(name=>typeof service[name] !== 'function')) throw new TypeError('Referral service adapter missing required methods')
}

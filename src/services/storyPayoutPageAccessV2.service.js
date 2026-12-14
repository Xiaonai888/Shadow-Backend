// Mount only after requireAdmin. A scoped short-lived grant is NOT an admin login token.
import { createHmac, timingSafeEqual } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { verifyAdminPasskeyPin, getAdminPasskeyPinStatus } from './adminPasskeyPin.service.js'

const AUD = 'shadow-story-payout-page-v2'
const ISS = 'shadow-backend'
const TTL = 15 * 60
const fail = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code })
function key() {
  const secret = process.env.JWT_SECRET
  if (!secret) throw fail(503, 'Payout protection unavailable')
  // Domain-separated key: page grant cannot authenticate as a normal admin JWT.
  return createHmac('sha256', secret).update(AUD).digest()
}
function identity(req) {
  const a = req.admin || {}
  const ids = { owner: String(a.admin_id || ''), session: String(a.session_id || ''), device: String(a.device_id || ''), login: String(a.jwt_id || a.jti || '') }
  if (String(a.role).toLowerCase() !== 'owner' || Object.values(ids).some(v => !v || v.length > 160) || !a.session || !a.device) throw fail(403, 'Owner session required')
  return ids
}
function same(a,b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''))
  return x.length === y.length && timingSafeEqual(x,y)
}
export async function unlockStoryPayoutPageV2(req,res) {
  res.set('Cache-Control','private, no-store')
  try {
    const ids = identity(req)
    const pin = String(req.body?.passkey_pin || '').trim()
    if (!/^\d{6}$/.test(pin)) throw fail(400,'Enter your 6-digit Passkey PIN')
    const result = await verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:'story_payout_page_v2'})
    if (!result.ok) return res.status(result.status || 403).json(result)
    const revision = result.status?.last_changed_at
    if (!revision || !result.status?.is_enabled) throw fail(403,'Passkey protection unavailable')
    const token = jwt.sign({v:2,...ids,revision}, key(), {algorithm:'HS256',audience:AUD,issuer:ISS,expiresIn:TTL})
    return res.json({ok:true,payout_access_token:token,expires_in_seconds:TTL,withdrawal_shared_access_ready:true})
  } catch(e) {return res.status(e.statusCode || 503).json({ok:false,message:e.statusCode?e.message:'Could not unlock payout page'})}
}
export async function requireStoryPayoutPageV2(req,res,next) {
  res.set('Cache-Control','private, no-store')
  try {
    const ids = identity(req)
    const token = req.get('X-Story-Payout-Access') || ''
    let claims
    try { if (!token || token.length>4096) throw Error(); claims=jwt.verify(token,key(),{algorithms:['HS256'],audience:AUD,issuer:ISS}) }
    catch {throw fail(403,'Unlock Story Payouts again','PAYOUT_PAGE_LOCKED')}
    if (claims.v!==2 || Object.keys(ids).some(k=>!same(ids[k],claims[k]))) throw fail(403,'Unlock Story Payouts again','PAYOUT_PAGE_LOCKED')
    const status = await getAdminPasskeyPinStatus({admin:req.admin})
    if (!status.is_enabled || !same(status.last_changed_at,claims.revision) || (status.locked_until && Date.parse(status.locked_until)>Date.now())) throw fail(403,'Unlock Story Payouts again','PAYOUT_PAGE_LOCKED')
    req.storyPayoutPageAccess = {owner:ids.owner, expiresAt:claims.exp*1000}
    return next()
  } catch(e) {return res.status(e.statusCode || 503).json({ok:false,code:e.code || 'PAYOUT_ACCESS_DENIED',message:e.statusCode?e.message:'Unable to verify payout access'})}
}

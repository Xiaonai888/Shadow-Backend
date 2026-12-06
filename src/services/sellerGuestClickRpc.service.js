import {SellerError,sellerUuid,sellerSlug} from './sellerPolicy.service.js'
import {SELLER_GUEST_COOKIE} from './sellerGuestToken.service.js'

// This service deliberately supports guests only. Authenticated clicks must
// not be downgraded to anonymous when buyer-history eligibility is unresolved.
// No token or digest from request JSON; the codec authenticates the cookie.
export function createSellerGuestClickRpc({db,codec}={}) {
  if(typeof db?.rpc!=='function'||['issue','readCookie','cookieHeader'].some(k=>typeof codec?.[k]!=='function'))throw new TypeError('Seller guest dependencies required')
  return async function click({headers={},slug,storyId}={}) {
    if(headers.authorization!==undefined)throw new SellerError('SELLER_READER_TRACKING_NOT_READY',503)
    const name=sellerSlug(slug),story=sellerUuid(storyId)
    const raw=headers.cookie
    if(raw!==undefined&&(typeof raw!=='string'||raw.length>16384))throw new SellerError('SELLER_INVALID_BODY',400)
    const matching=(raw||'').split(';').filter(v=>v.trim().startsWith(SELLER_GUEST_COOKIE+'='))
    // Reject ambiguous cookies instead of choosing one or silently resetting.
    if(matching.length>1)throw new SellerError('SELLER_INVALID_BODY',400)
    const existing=codec.readCookie(raw),guest=existing||codec.issue()
    const {data,error}=await db.rpc('shadow_seller_guest_click_server_v1',{
      p_slug:name,p_story:story,p_digest:guest.digest,p_cookie_expires:guest.expiresAt,
    })
    if(error){const known={SELLER_DISABLED:503,SELLER_AUTHOR_POLICY_NOT_READY:503,SELLER_INVALID_INPUT:400};const code=error.message;throw new SellerError(Object.hasOwn(known,code)?code:'SELLER_OPERATION_FAILED',known[code]||503)}
    if(typeof data!=='boolean')throw new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
    // Issue the cookie only for a successfully recorded anonymous touch.
    // No renewal of an existing cookie and no browser-readable identity.
    return {tracked:data,cookieHeader:data&&!existing?codec.cookieHeader(guest.token):null}
  }
}

import {SellerError,sellerUuid} from './sellerPolicy.service.js'
import {SELLER_GUEST_COOKIE} from './sellerGuestToken.service.js'
const fail=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
// Caller must authenticate a reader using requireUser. Cookie proof is never
// read from request JSON. Missing/expired cookie is an ordinary no-attribution.
export function createSellerGuestClaimRpc({db,codec}={}) {
  if(typeof db?.rpc!=='function'||typeof codec?.readCookie!=='function')throw new TypeError('Seller claim dependencies required')
  return async function claim({userId,storyId,headers={}}={}) {
    const buyer=sellerUuid(userId),story=sellerUuid(storyId)
    const raw=headers.cookie
    if(raw!==undefined&&(typeof raw!=='string'||raw.length>16384))throw new SellerError('SELLER_INVALID_BODY',400)
    if((raw||'').split(';').filter(x=>x.trim().startsWith(SELLER_GUEST_COOKIE+'=')).length>1)throw new SellerError('SELLER_INVALID_BODY',400)
    const guest=codec.readCookie(raw)
    if(!guest)return {tracked:false}
    if(typeof guest.digest!=='string'||!/^[0-9a-f]{64}$/.test(guest.digest))throw fail()
    const {data,error}=await db.rpc('shadow_seller_guest_claim_server_v1',{p_buyer:buyer,p_story:story,p_digest:guest.digest})
    if(error){const known={SELLER_DISABLED:503,SELLER_AUTHOR_POLICY_NOT_READY:503,SELLER_FORBIDDEN:403,SELLER_INVALID_INPUT:400,SELLER_GUEST_CLAIM_EXPIRED:409};const c=error.message;throw new SellerError(Object.hasOwn(known,c)?c:'SELLER_OPERATION_FAILED',Object.hasOwn(known,c)?known[c]:503)}
    if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.tracked!=='boolean')throw fail()
    if(!data.tracked)return {tracked:false}
    if(!['clicked','interested','active'].includes(data.state))throw fail()
    return {tracked:true,state:data.state}
  }
}

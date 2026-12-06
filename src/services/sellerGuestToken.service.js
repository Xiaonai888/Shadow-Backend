import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto'

// Pure server-side cookie codec. NOT middleware or buyer authentication.
// Caller must use a dedicated stable secret, verified origin/CSRF, and rate
// limits before issuing cookies. Never accept a token/digest from JSON input.
export const SELLER_GUEST_COOKIE='__Host-shadow_seller_guest_v1'
const TTL=30*24*60*60
const TOKEN=/^v1\.([A-Za-z0-9_-]{43})\.([1-9][0-9]{9,10})\.([A-Za-z0-9_-]{43})$/
export function createSellerGuestTokenCodec({secret,now=Date.now,entropy=randomBytes}={}) {
  if(!Buffer.isBuffer(secret)||secret.length<32||typeof now!=='function'||typeof entropy!=='function')throw new TypeError('Dedicated seller guest secret required')
  const key=Buffer.from(secret)
  const mac=(domain,value)=>createHmac('sha256',key).update(domain+'\0'+value).digest()
  const seconds=()=>{const n=Math.floor(now()/1000);if(!Number.isSafeInteger(n)||n<1000000000)throw new Error('Invalid guest clock');return n}
  function verify(token){
    if(typeof token!=='string'||token.length>128)return null
    const m=TOKEN.exec(token);if(!m)return null
    const [,nonce,expiryText,signature]=m,expiry=Number(expiryText),current=seconds()
    if(expiry<=current||expiry>current+TTL)return null
    const raw=Buffer.from(nonce,'base64url'),sig=Buffer.from(signature,'base64url')
    if(raw.length!==32||raw.toString('base64url')!==nonce||sig.length!==32||sig.toString('base64url')!==signature)return null
    const expected=mac('seller-guest-sign-v1',`v1.${nonce}.${expiryText}`)
    if(!timingSafeEqual(sig,expected))return null
    return {digest:mac('seller-guest-db-v1',nonce).toString('hex'),expiresAt:new Date(expiry*1000).toISOString()}
  }
  function issue(){
    const bytes=entropy(32);if(!Buffer.isBuffer(bytes)||bytes.length!==32)throw new Error('Invalid guest entropy')
    const prefix=`v1.${bytes.toString('base64url')}.${seconds()+TTL}`
    const token=prefix+'.'+mac('seller-guest-sign-v1',prefix).toString('base64url')
    const verified=verify(token);if(!verified)throw new Error('Invalid issued guest token')
    return {token,...verified}
  }
  function readCookie(header){
    if(typeof header!=='string'||header.length>16384)return null
    const matches=header.split(';').map(x=>x.trim()).filter(x=>x.startsWith(SELLER_GUEST_COOKIE+'='))
    return matches.length===1?verify(matches[0].slice(SELLER_GUEST_COOKIE.length+1)):null
  }
  function cookieHeader(token){
    const v=verify(token);if(!v)throw new Error('Invalid guest cookie')
    const remaining=Math.floor(Date.parse(v.expiresAt)/1000)-seconds();if(remaining<=0)throw new Error('Expired guest cookie')
    // __Host- prevents sibling-domain cookie injection. Only seller routes read it.
    // Cross-origin use requires explicit approved CORS origin and
    // CSRF checks; third-party-cookie blocking must be tested before release.
    return `${SELLER_GUEST_COOKIE}=${token}; Path=/; Max-Age=${remaining}; Secure; HttpOnly; SameSite=None`
  }
  return Object.freeze({issue,verify,readCookie,cookieHeader})
}

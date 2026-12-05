// Shared between Node and Cloudflare Worker. No dependency on reader JWT or Supabase.
export const GRANT_SECONDS = 300
export const MEDIA_PREFIX = '/character-media/'
export const REF_ORIGIN = 'https://character-media.invalid'
const KEY = /^author-characters\/(profile|gallery)\/([a-zA-Z0-9_-]{1,128})\/([0-9]{10,17}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp)$/
export function parseObjectKey(key) {
  if (typeof key !== 'string') return null
  const m = KEY.exec(key)
  return m && m[0] === key ? { key, kind:m[1], authorId:m[2], file:m[3], maxBytes:m[1]==='profile'?204800:512000 } : null
}
export function objectRef(key) {
  if (!parseObjectKey(key)) throw new Error('CHARACTER_MEDIA_INVALID_KEY')
  return `${REF_ORIGIN}/${key}`
}
// Legacy references may be accepted ONLY from an already-authorized DB projection;
// object bytes must exist in the PRIVATE bucket. No public URL fallback.
export function parseObjectRef(ref, legacyBase = '') {
  if (typeof ref !== 'string' || ref.length > 2048) return null
  let u; try { u = new URL(ref) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null
  const bases = [REF_ORIGIN]
  if (legacyBase) {
    try { const b = new URL(legacyBase); if (b.protocol === 'https:' && !b.username && !b.password && !b.search && !b.hash) bases.push(b.href.replace(/\/+$/, '')) } catch {}
  }
  for (const base of bases) {
    if (!ref.startsWith(base+'/')) continue
    const key = ref.slice(base.length+1), parsed = parseObjectKey(key)
    if (parsed && ref === base+'/'+key) return parsed
  }
  return null
}
export function parseMediaPath(pathname) {
  return typeof pathname==='string' && pathname.startsWith(MEDIA_PREFIX) ? parseObjectKey(pathname.slice(MEDIA_PREFIX.length)) : null
}
const utf8 = new TextEncoder()
const decode = new TextDecoder('utf-8', {fatal:true})
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
function unb64(s) {
  if(typeof s!=='string'||!s||!(/^[A-Za-z0-9_-]+$/).test(s)||s.length%4===1)throw Error('INVALID_BASE64')
  const bytes=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))
  if(b64(bytes)!==s)throw Error('INVALID_BASE64')
  return bytes
}
async function hmacKey(secret, usage) {
  if (typeof secret!=='string'||!(/^[0-9a-fA-F]{64}$/).test(secret)) throw Error('CHARACTER_MEDIA_SECRET_REQUIRED')
  const bytes=Uint8Array.from(secret.match(/../g),x=>parseInt(x,16))
  return crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,[usage])
}
// Only mint after authenticated owner/read permission has been established by the existing RPCs.
export async function mintGrant(key, secret, now = Math.floor(Date.now()/1000)) {
  if(!parseObjectKey(key)||!Number.isSafeInteger(now)||now<0)throw Error('CHARACTER_MEDIA_INVALID_GRANT')
  const payload=b64(utf8.encode(JSON.stringify({v:1,aud:'shadow-character-media',key,iat:now,exp:now+GRANT_SECONDS})))
  const sig=await crypto.subtle.sign('HMAC',await hmacKey(secret,'sign'),utf8.encode(payload))
  return `${payload}.${b64(new Uint8Array(sig))}`
}
export async function verifyGrant(token, key, secret, now=Math.floor(Date.now()/1000)) {
  try {
    if(!parseObjectKey(key)||typeof token!=='string'||token.length>2048||!Number.isSafeInteger(now))return false
    const parts=token.split('.');if(parts.length!==2)return false
    const sig=unb64(parts[1]);if(sig.length!==32)return false
    if(!await crypto.subtle.verify('HMAC',await hmacKey(secret,'verify'),sig,utf8.encode(parts[0])))return false
    const p=JSON.parse(decode.decode(unb64(parts[0])))
    return p?.v===1&&p.aud==='shadow-character-media'&&p.key===key&&Number.isSafeInteger(p.iat)&&Number.isSafeInteger(p.exp)&&p.iat<=now+5&&p.exp-p.iat===GRANT_SECONDS&&now<p.exp
  }catch{return false}
}
export function isVerifiedWebpHeader(bytes, size) {
  if(!(bytes instanceof Uint8Array)||bytes.length<16||!Number.isSafeInteger(size)||size<16)return false
  const ascii=(a,b)=>String.fromCharCode(...bytes.slice(a,b))
  return ascii(0,4)==='RIFF'&&new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)===size-8&&ascii(8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(ascii(12,16))
}

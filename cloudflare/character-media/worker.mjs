import {parseMediaPath,verifyGrant} from './policy.mjs'
// Route ONLY the dedicated /character-media/* path. Bind a PRIVATE bucket.
// No cookies, query grants, public origin, Render/Supabase requests, or shared CDN cache.
const BASE_HEADERS = {'Cache-Control':'private, no-store, max-age=0','X-Robots-Tag':'noindex, noimageindex, nosnippet','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'}
function result(status,method,body='',extra={}) {
  return new Response(method==='HEAD'?null:body,{status,headers:{...BASE_HEADERS,'Content-Type':'text/plain; charset=utf-8',...extra}})
}
export async function handleCharacterMedia(request,env) {
  const method=request.method,url=new URL(request.url)
  const origin=env?.CHARACTER_MEDIA_SITE_ORIGIN || 'https://www.shadowerabook.site'
  if(url.origin!==origin)return result(404,method)
  if(method!=='GET'&&method!=='HEAD')return result(405,method,'Method not allowed',{Allow:'GET, HEAD'})
  if(env?.CHARACTER_PRIVATE_MEDIA_ENABLED!=='true')return result(404,method)
  const info=parseMediaPath(url.pathname)
  if(!info||url.search)return result(404,method)
  if(!env.CHARACTER_MEDIA_BUCKET||!env.CHARACTER_MEDIA_LIMITER?.limit||!(/^[0-9a-fA-F]{64}$/).test(env.CHARACTER_MEDIA_GRANT_SECRET||''))return result(503,method,'Unavailable')
  try{
    const ip=request.headers.get('CF-Connecting-IP')||'unknown'
    if((await env.CHARACTER_MEDIA_LIMITER.limit({key:ip})).success!==true)return result(429,method,'Too many requests',{'Retry-After':'60'})
    // The image URL by itself is not a capability. Only the separate grant header is accepted.
    const grant=request.headers.get('X-Character-Media-Grant')||''
    if(!await verifyGrant(grant,info.key,env.CHARACTER_MEDIA_GRANT_SECRET))return result(401,method,'Account access required')
    const obj=method==='HEAD'?await env.CHARACTER_MEDIA_BUCKET.head(info.key):await env.CHARACTER_MEDIA_BUCKET.get(info.key)
    if(!obj)return result(404,method)
    if(!Number.isSafeInteger(obj.size)||obj.size<16||obj.size>info.maxBytes||obj.httpMetadata?.contentType!=='image/webp'){
      await obj.body?.cancel?.();return result(404,method)
    }
    if(method==='GET'&&!obj.body)return result(503,method,'Unavailable')
    return new Response(method==='HEAD'?null:obj.body,{status:200,headers:{...BASE_HEADERS,'Content-Type':'image/webp','Content-Length':String(obj.size)}})
  }catch{return result(503,method,'Unavailable')}
}
export default {fetch:handleCharacterMedia}

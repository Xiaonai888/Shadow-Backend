import {SITE,UUID,MAX_BYTES,INDEX_KEY,shardKey,normalizeStock,normalizeIndex,renderPreview,renderIndex,renderShard,hasPublicProfile,robotsForCharacter,MAX_PROFILE_BYTES} from './static-stock.mjs'
// Deploy ONLY after stock publication and account-required detail are ready.
// Routes: /character-preview/* and /sitemap-characters*. Never route the SPA detail through this Worker.
const HTML='text/html; charset=utf-8', XML='application/xml; charset=utf-8'
const headers=(type)=>({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"})
function response(body,status,method,type='text/plain; charset=utf-8',extra={}){
 const h={...headers(type),...extra};if(status!==200)h['X-Robots-Tag']='noindex';if(status===503||status===429)h['Retry-After']='60';return new Response(method==='HEAD'?null:body,{status,headers:h})
}
// R2 HEAD verifies the current object version. A 30-day edge cache stores immutable
// version-keyed JSON, never an unversioned public HTML response. No global purge race.
// Every request still costs a Cloudflare operation; no Render/Supabase fallback.
async function loadStock(key,bucket,cache,ctx){
 const meta=await bucket.head(key);if(!meta)return null
 if(meta.size>MAX_BYTES||!meta.etag)throw Error('STOCK_TOO_LARGE_OR_INVALID')
 // Internal cache keys are within this Worker's route and cannot match a public route.
 const cacheUrl=etag=>`${SITE}/character-preview/__internal_stock_v3/${encodeURIComponent(key)}/${encodeURIComponent(etag)}`
 const cacheKey=new Request(cacheUrl(meta.etag))
 let hit=null;try{hit=await cache?.match(cacheKey)}catch{}
 if(hit)return hit.json()
 const obj=await bucket.get(key);if(!obj)return null
 if(obj.size>MAX_BYTES||!obj.etag)throw Error('INVALID_STOCK')
 const raw=JSON.parse(await obj.text())
 const data=key===INDEX_KEY?normalizeIndex(raw):normalizeStock(raw,key.slice(-7,-5))
 const body=JSON.stringify(data)
 const actualKey=new Request(cacheUrl(obj.etag))
 if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(actualKey,new Response(body,{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age=2592000'}})).catch(()=>{}))
 return data
}
function verifiedWebp(bytes,size){
 if(bytes.byteLength!==size||size<16)return false
 const a=new Uint8Array(bytes), ascii=(i,j)=>String.fromCharCode(...a.subarray(i,j))
 return ascii(0,4)==='RIFF'&&new DataView(bytes).getUint32(4,true)===size-8&&ascii(8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(ascii(12,16))
}
async function readPublicProfile(row,bucket,method){
 // A public UUID is resolved against current private stock. Never accept a media key from the URL.
 const obj=method==='HEAD'?await bucket.head(row.profile_key):await bucket.get(row.profile_key)
 if(!obj)return response('Not found',404,method)
 if(!Number.isSafeInteger(obj.size)||obj.size<16||obj.size>MAX_PROFILE_BYTES||obj.httpMetadata?.contentType!=='image/webp'){
  await obj.body?.cancel?.();return response('Not found',404,method)
 }
 let bytes=null
 if(method==='GET'){
  if(typeof obj.arrayBuffer!=='function')return response('Unavailable',503,method)
  bytes=await obj.arrayBuffer();if(!verifiedWebp(bytes,obj.size))return response('Not found',404,method)
 }
 // No public image cache that could bypass a later revocation in stock.
 return response(bytes,200,method,'image/webp',{'Content-Length':String(obj.size),'Cache-Control':'private, no-store, max-age=0','Cross-Origin-Resource-Policy':'same-origin'})
}
export async function handleStaticSeo(request,env,ctx,{cache=globalThis.caches?.default}={}){
 const url=new URL(request.url),method=request.method
 if(url.origin!==SITE)return response('Not found',404,method)
 if(!['GET','HEAD'].includes(method))return response('Method not allowed',405,method)
 if(env?.CHARACTER_STATIC_SEO_ENABLED!=='true')return response('Not found',404,method)
 if(!env.SEO_STOCK)return response('Temporarily unavailable',503,method)
 const detail=/^\/character-preview\/([^/]+)\/?$/.exec(url.pathname),shard=/^\/sitemap-characters-([0-9a-f]{2})\.xml$/.exec(url.pathname)
 const image=/^\/character-preview\/([0-9a-f-]{36})\/profile\.webp$/.exec(url.pathname)
 const imagesEnabled=env.CHARACTER_SEO_PUBLIC_PROFILE_ENABLED==='true'&&typeof env.CHARACTER_MEDIA_BUCKET?.get==='function'&&typeof env.CHARACTER_MEDIA_BUCKET?.head==='function'
 if(url.search||(!detail&&!shard&&!image&&url.pathname!=='/sitemap-characters.xml'))return response('Not found',404,method)
 if(detail&&!UUID.test(detail[1].toLowerCase()))return response('Not found',404,method)
 if(image&&(!imagesEnabled||!UUID.test(image[1])))return response('Not found',404,method)
 try{
  // Same existing preview rate limit for image requests; no new bindings for rate limits.
  const limiter=detail||image?env.SEO_PREVIEW_LIMITER:env.SEO_SITEMAP_LIMITER
  if(!limiter?.limit)return response('Temporarily unavailable',503,method)
  const ip=request.headers.get('CF-Connecting-IP')||'unknown'
  if(image&&(ip==='unknown'||ip.length>64))return response('Temporarily unavailable',503,method)
  if((await limiter.limit({key:ip})).success!==true)return response('Too many requests',429,method)
  if(detail||image){const id=(detail||image)[1].toLowerCase();if(!UUID.test(id))return response('Not found',404,method)
   const stock=await loadStock(shardKey(id.slice(0,2)),env.SEO_STOCK,cache,ctx);if(!stock)return response('Not found',404,method)
   const row=normalizeStock(stock,id.slice(0,2)).items.find(r=>r.id===id);if(!row)return response('Not found',404,method)
   if(image){if(!hasPublicProfile(row,imagesEnabled))return response('Not found',404,method);return await readPublicProfile(row,env.CHARACTER_MEDIA_BUCKET,method)}
   const extra={'X-Robots-Tag':robotsForCharacter(row,imagesEnabled)}
   if(hasPublicProfile(row,imagesEnabled))extra['Content-Security-Policy']="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
   return response(renderPreview(row,imagesEnabled),200,method,HTML,extra)
  }
  if(url.pathname==='/sitemap-characters.xml'){const stock=await loadStock(INDEX_KEY,env.SEO_STOCK,cache,ctx);if(!stock)return response('Temporarily unavailable',503,method);return response(renderIndex(normalizeIndex(stock)),200,method,XML)}
  if(shard){const stock=await loadStock(shardKey(shard[1]),env.SEO_STOCK,cache,ctx);if(!stock)return response('Not found',404,method);return response(renderShard(normalizeStock(stock,shard[1]),imagesEnabled),200,method,XML)}
  return response('Not found',404,method)
 }catch{return response('Temporarily unavailable',503,method)}
}
export default {fetch:handleStaticSeo}

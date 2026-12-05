import {SITE,UUID,MAX_BYTES,INDEX_KEY,shardKey,normalizeStock,normalizeIndex,renderPreview,renderIndex,renderShard} from './static-stock.mjs'
// Deploy ONLY after stock publication and account-required detail are ready.
// Routes: /character-preview/* and /sitemap-characters*. Never route the SPA detail through this Worker.
const headers=(type)=>({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"})
function response(body,status,method,type='text/plain; charset=utf-8'){
 const h=headers(type);if(status!==200)h['X-Robots-Tag']='noindex';if(status===503||status===429)h['Retry-After']='60';return new Response(method==='HEAD'?null:body,{status,headers:h})
}
// R2 HEAD verifies the current object version. A 30-day edge cache stores immutable
// version-keyed JSON, never an unversioned public HTML response. No global purge race.
// Every request still costs a Cloudflare operation; no Render/Supabase fallback.
async function loadStock(key,bucket,cache,ctx){
 const meta=await bucket.head(key);if(!meta)return null
 if(meta.size>MAX_BYTES||!meta.etag)throw Error('STOCK_TOO_LARGE_OR_INVALID')
 const cacheKey=new Request(`${SITE}/__internal_character_stock/${encodeURIComponent(key)}/${encodeURIComponent(meta.etag)}`)
 let hit=null;try{hit=await cache?.match(cacheKey)}catch{}
 if(hit)return hit.json()
 const obj=await bucket.get(key);if(!obj)return null
 if(obj.size>MAX_BYTES||!obj.etag)throw Error('INVALID_STOCK')
 const raw=JSON.parse(await obj.text())
 const data=key===INDEX_KEY?normalizeIndex(raw):normalizeStock(raw,key.slice(-7,-5))
 const body=JSON.stringify(data)
 const actualKey=new Request(`${SITE}/__internal_character_stock/${encodeURIComponent(key)}/${encodeURIComponent(obj.etag)}`)
 if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(actualKey,new Response(body,{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age=2592000'}})).catch(()=>{}))
 return data
}
export async function handleStaticSeo(request,env,ctx,{cache=globalThis.caches?.default}={}){
 const url=new URL(request.url),method=request.method
 if(url.origin!==SITE)return response('Not found',404,method)
 if(!['GET','HEAD'].includes(method))return response('Method not allowed',405,method)
 if(env?.CHARACTER_STATIC_SEO_ENABLED!=='true')return response('Not found',404,method)
 if(!env.SEO_STOCK)return response('Temporarily unavailable',503,method)
 const detail=/^\/character-preview\/([^/]+)\/?$/.exec(url.pathname),shard=/^\/sitemap-characters-([0-9a-f]{2})\.xml$/.exec(url.pathname)
 if(!detail&&!shard&&url.pathname!=='/sitemap-characters.xml')return response('Not found',404,method)
 if(detail&&!UUID.test(detail[1].toLowerCase()))return response('Not found',404,method)
 try{
  // Configure separate Cloudflare Rate Limiting bindings before enabling.
  const limiter=detail?env.SEO_PREVIEW_LIMITER:env.SEO_SITEMAP_LIMITER
  if(!limiter?.limit)return response('Temporarily unavailable',503,method)
  const ip=request.headers.get('CF-Connecting-IP')||'unknown'
  if((await limiter.limit({key:ip})).success!==true)return response('Too many requests',429,method)
  if(detail){const id=detail[1].toLowerCase();if(!UUID.test(id))return response('Not found',404,method)
   const stock=await loadStock(shardKey(id.slice(0,2)),env.SEO_STOCK,cache,ctx);if(!stock)return response('Not found',404,method)
   const row=normalizeStock(stock,id.slice(0,2)).items.find(r=>r.id===id);return row?response(renderPreview(row),200,method,'text/html; charset=utf-8'):response('Not found',404,method)
  }
  if(url.pathname==='/sitemap-characters.xml'){const stock=await loadStock(INDEX_KEY,env.SEO_STOCK,cache,ctx);if(!stock)return response('Temporarily unavailable',503,method);return response(renderIndex(normalizeIndex(stock)),200,method,'application/xml; charset=utf-8')}
  if(shard){const stock=await loadStock(shardKey(shard[1]),env.SEO_STOCK,cache,ctx);if(!stock)return response('Not found',404,method);return response(renderShard(normalizeStock(stock,shard[1])),200,method,'application/xml; charset=utf-8')}
  return response('Not found',404,method)
 }catch{return response('Temporarily unavailable',503,method)}
}
export default {fetch:handleStaticSeo}

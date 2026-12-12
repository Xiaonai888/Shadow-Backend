import { siteOrigin, UUID, publicCoverOrigin, publicStoryCover } from './stock.mjs'
import { INDEX_PATH, PREVIEW_ROOT, INDEX_ROBOTS, robotsForStory, renderIndex, renderShard, renderPreview } from './render.mjs'
import { readManifest, readShard } from './storage.mjs'
const XML = 'application/xml; charset=utf-8'
const HTML = 'text/html; charset=utf-8'
function reply(request,body,status,type='text/plain; charset=utf-8',extra={}) {
  const headers = {'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'X-Robots-Tag':status===200&&type===HTML?INDEX_ROBOTS:status===200&&type===XML?'noindex':'noindex,nofollow',...extra}
  return new Response(request.method==='HEAD'?null:body,{status,headers})
}
export function classifyPath(path) {
  if (path===INDEX_PATH) return {kind:'index'}
  const shard = /^\/sitemap-stories-([0-9a-f]{2})\.xml$/.exec(path)
  if (shard) return {kind:'shard',prefix:shard[1]}
  if (path.startsWith(PREVIEW_ROOT)) {
    const id = path.slice(PREVIEW_ROOT.length)
    if (UUID.test(id)) return {kind:'preview',id,prefix:id.slice(0,2)}
  }
  return null
}
// Route ONLY /story-preview/* and /sitemap-stories*.xml. Never /story/*,
// /api/* or /*. Do not expose the bucket or internal cache paths publicly.
export async function handleStorySeo(request, env, ctx, {cache=globalThis.caches?.default,now=Date.now}={}) {
  const missing=()=>reply(request,'Not found',404)
  const unavailable=()=>reply(request,'Temporarily unavailable',503,undefined,{'Retry-After':'60'})
  try {
    if (env?.SHADOW_STORY_STATIC_SEO_ENABLED!=='true') return missing()
    const origin=siteOrigin(env.SEO_SITE_ORIGIN), url=new URL(request.url)
    // Optional, exact public Cloudflare media origin. Missing or invalid means text-only.
    const mediaOrigin=publicCoverOrigin(env.R2_PUBLIC_URL)
    if (url.origin!==origin) return missing()
    const route=classifyPath(url.pathname)
    if (!route || url.search) return missing()
    if (!['GET','HEAD'].includes(request.method)) return reply(request,'Method not allowed',405,undefined,{Allow:'GET, HEAD'})
    if (!env.SEO_STOCK?.get) return unavailable()
    const limiter=route.kind==='preview'?env.SEO_PREVIEW_LIMITER:env.SEO_SITEMAP_LIMITER
    const ip=request.headers.get('CF-Connecting-IP')
    if (!limiter?.limit || !ip || ip.length>64) return unavailable()
    if ((await limiter.limit({key:ip})).success!==true) return reply(request,'Too many requests',429,undefined,{'Retry-After':'60'})
    const manifest=await readManifest(env.SEO_STOCK,origin,now())
    if (route.kind==='index') return reply(request,renderIndex(manifest,origin),200,XML)
    const entry=manifest.shards.find(s=>s.prefix===route.prefix)
    if (!entry) return missing()
    const rows=await readShard(env.SEO_STOCK,entry,origin,cache,ctx)
    if (route.kind==='shard') return reply(request,renderShard(rows,origin,mediaOrigin),200,XML)
    const row=rows.find(r=>r.id===route.id)
    if (!row) return missing()
    const imageHeaders=publicStoryCover(row,mediaOrigin)?{'Content-Security-Policy':`default-src 'none'; img-src ${mediaOrigin}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`}:{}
    return reply(request,renderPreview(row,origin,mediaOrigin),200,HTML,{'X-Robots-Tag':robotsForStory(row,mediaOrigin),...imageHeaders})
  } catch { return unavailable() }
}
export default {fetch:handleStorySeo}

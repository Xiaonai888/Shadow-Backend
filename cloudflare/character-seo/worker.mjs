// Shadow Character SEO edge route. Deploy as an ES module Worker, NOT a new custom domain.
// Match only www.shadowerabook.site/event/characters/* and www.shadowerabook.site/sitemap-characters*.
// Keep the existing origin, DNS and other Worker routes intact. See deployment notes.
const SITE = 'https://www.shadowerabook.site'
const API = 'https://shadow-backend-kucw.onrender.com'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CHARACTER = /^\/event\/characters\/([^/]+)\/?$/
const SITEMAP = /^\/sitemap-characters(?:-(all|[0-9a-f]{2}))?\.xml$/
const MARK = 'data-shadow-character-seo'

function clean(value, limit) {
  return Array.from(typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '').slice(0, limit).join('')
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
}
export function routeFor(path) {
  const map = SITEMAP.exec(path)
  if (map) return {kind:'sitemap', endpoint: `/api/character-seo/sitemap${map[1] ? `/${map[1]}` : ''}`}
  if (path.startsWith('/sitemap-characters')) return {kind:'missing'}
  const detail = CHARACTER.exec(path)
  if (detail) return UUID.test(detail[1]) ? {kind:'character',id:detail[1].toLowerCase()} : {kind:'invalid-character'}
  if (path.startsWith('/event/characters/')) return {kind:'invalid-character'}
  return {kind:'pass'}
}
export function metadataFor(data, id) {
  if (typeof id !== 'string' || !UUID.test(id) || data?.ok !== true || data.seo_indexable !== true || typeof data.character?.id !== 'string' || data.character.id.toLowerCase() !== id.toLowerCase()) return null
  const c = data.character
  const name = clean(c.name,100), author = clean(c.author_name,100)
  if (!name) return null
  const title = `${name}${author ? ` — ${author}` : ''} | Shadow`
  const description = clean(c.biography,155) || clean(`${name}${author ? ` — ${author}` : ''}. Character profile on Shadow.`,155)
  // No notes, raw payload, gallery or image URLs are included in edge metadata.
  return {title,description,canonical:`${SITE}/event/characters/${id.toLowerCase()}`}
}
export function headMarkup(meta) {
  const tag = `${MARK}="1"`
  return `<title ${tag}>${escapeHtml(meta.title)}</title><meta ${tag} name="description" content="${escapeHtml(meta.description)}"><link ${tag} rel="canonical" href="${escapeHtml(meta.canonical)}">`
}
function plain(message,status,head=false) {
  return new Response(head ? null : message,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}})
}
async function apiFetch(path, accept, fetcher) {
  // Never forward reader cookies, Authorization, query parameters or request body.
  const controller = new AbortController()
  const timer = setTimeout(()=>controller.abort(),8000)
  try {
    const res = await fetcher(`${API}${path}`,{method:'GET',headers:{Accept:accept},redirect:'manual',signal:controller.signal,cache:'no-store',cf:{cacheTtl:0,cacheEverything:false}})
    if (!res.ok) return {status:res.status,body:null}
    const type = res.headers.get('Content-Type') || ''
    if (accept === 'application/xml' && !/^(application|text)\/xml\b/i.test(type)) return {status:503,body:null}
    if (accept === 'application/json' && !/^application\/json\b/i.test(type)) return {status:503,body:null}
    return {status:200,body:accept==='application/xml'?await res.text():await res.json()}
  } catch { return {status:503,body:null} }
  finally {clearTimeout(timer)}
}
function noStoreHeaders(origin) {
  const h=new Headers(origin.headers)
  h.set('Cache-Control','private, no-store')
  h.delete('ETag');h.delete('Last-Modified');h.delete('Content-Length');h.delete('Content-Encoding')
  return h
}
function rewriteHtml(response,meta,Rewriter) {
  // Preserve any origin noindex header; do not remove site-wide restrictions.
  if (!meta) return response
  const remove={element(el){el.remove()}}
  return new Rewriter()
    .on('title',remove)
    .on('meta[name="description"]',remove)
    .on('link[rel="canonical"]',remove)
    .on('head',{element(el){el.append(headMarkup(meta),{html:true})}})
    .transform(response)
}
export async function handleRequest(request,{fetcher=fetch,Rewriter=globalThis.HTMLRewriter}={}) {
  const url=new URL(request.url), head=request.method==='HEAD'
  // Worker routes are scoped to the canonical host, not workers.dev or arbitrary hosts.
  if(url.origin!==SITE)return plain('Not found',404,head)
  const route=routeFor(url.pathname)
  if(route.kind==='pass')return fetcher(request)
  if(!['GET','HEAD'].includes(request.method))return plain('Method not allowed',405,head)
  if(route.kind==='missing')return plain('Not found',404,head)
  if(route.kind==='sitemap'){
    const result=await apiFetch(route.endpoint,'application/xml',fetcher)
    if(result.status!==200)return plain(result.status===404?'Not found':'Sitemap temporarily unavailable',result.status===404?404:503,head)
    return new Response(head?null:result.body,{headers:{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
  }
  // Fetch the existing SPA shell on the same origin route, without conditional cache headers.
  // On a Cloudflare Route, fetch(incoming request) reaches the current origin.
  const originHeaders=new Headers(request.headers)
  originHeaders.delete('If-None-Match');originHeaders.delete('If-Modified-Since');originHeaders.delete('Range')
  const originRequest=new Request(request,{headers:originHeaders,cache:'no-store'})
  const resultPromise=route.kind==='character'?apiFetch(`/api/character-discovery/${route.id}`,'application/json',fetcher):Promise.resolve({status:404,body:null})
  let origin
  try{origin=await fetcher(originRequest,{cf:{cacheTtl:0,cacheEverything:false}})}catch{return plain('Temporarily unavailable',503,head)}
  const result=await resultPromise
  // Preserve redirects and non-HTML/error responses. Never make origin failures indexable.
  if(!origin.ok||!/^text\/html\b/i.test(origin.headers.get('Content-Type')||'')){
    const h=new Headers(origin.headers);h.set('Cache-Control','private, no-store');h.set('X-Robots-Tag','noindex')
    return new Response(head?null:origin.body,{status:origin.status,headers:h})
  }
  const meta=route.kind==='character'&&result.status===200?metadataFor(result.body,route.id):null
  const status=result.status===404?404:result.status===200?200:503
  const h=noStoreHeaders(origin)
  // HTMLRewriter may fail if the deployment is not a Worker runtime. Fail closed.
  const canRewrite=!!meta&&typeof Rewriter==='function'
  if(!canRewrite)h.set('X-Robots-Tag','noindex')
  if(status===503)h.set('Retry-After','60')
  // Fetch bodies are decoded by the runtime; response compression is negotiated again.
  const response=new Response(head?null:origin.body,{status,headers:h})
  return !head&&canRewrite?rewriteHtml(response,meta,Rewriter):response
}
export default {fetch:request=>handleRequest(request)}

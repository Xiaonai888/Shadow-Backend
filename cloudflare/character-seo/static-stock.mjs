// Shared stock contract for the future publisher and R2-only edge. No live API fallback.
export const SITE = 'https://www.shadowerabook.site'
export const PREFIX = 'character-seo/v2/'
export const MAX_ROWS = 10000
export const MAX_BYTES = 16 * 1024 * 1024
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const SHARD = /^[0-9a-f]{2}$/
const clean = (v,max) => Array.from(typeof v==='string'?v.replace(/\s+/gu,' ').trim():'').slice(0,max).join('')
const escape = v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export function shardKey(shard){if(!SHARD.test(shard))throw Error('INVALID_SHARD');return `${PREFIX}shards/${shard}.json`}
export const INDEX_KEY = `${PREFIX}index.json`
export function normalizeStock(data,shard){
 if(!SHARD.test(shard)||data?.ok!==true||data.shard!==shard||typeof data.revision!=='string'||!/^[1-9]\d{0,18}$/.test(data.revision)||!Array.isArray(data.items)||data.items.length>MAX_ROWS)throw Error('INVALID_STOCK')
 const seen=new Set(),items=data.items.map(row=>{
  if(typeof row?.id!=='string'||!UUID.test(row.id)||!row.id.startsWith(shard)||seen.has(row.id))throw Error('INVALID_ID')
  seen.add(row.id);const name=clean(row.name,100),story=clean(row.story,200);if(!name)throw Error('INVALID_NAME')
  return {id:row.id,name,...(story?{story}:{})}
 }).sort((a,b)=>a.id.localeCompare(b.id))
 return {ok:true,shard,revision:data.revision,items}
}
export function normalizeIndex(data){
 if(!Array.isArray(data?.shards)||data.shards.length>256||data.shards.some(s=>typeof s!=='string'||!SHARD.test(s))||new Set(data.shards).size!==data.shards.length)throw Error('INVALID_INDEX')
 return {shards:[...data.shards].sort()}
}
// Same public page for Google and humans. No app JS, images or background requests.
export function renderPreview(row){
 const name=escape(row.name),story=row.story?`<p>Story: ${escape(row.story)}</p>`:'',url=`${SITE}/character-preview/${row.id}`
 const description=escape(`${row.name} — registered character on Shadow.${row.story?' Story: '+row.story:''}`)
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} | Shadow</title><meta name="description" content="${description}"><meta name="robots" content="max-snippet:160,max-image-preview:none"><link rel="canonical" href="${url}"><style>body{font:16px system-ui,sans-serif;max-width:38rem;margin:4rem auto;padding:0 1.2rem;line-height:1.6}a{color:inherit}h1{overflow-wrap:anywhere}.button{display:inline-block;padding:.7rem 1rem;border:1px solid;border-radius:.5rem}</style></head><body><header>Shadow</header><main><h1>${name}</h1><p>Registered character on Shadow.</p>${story}<p>Sign in or create an account to explore this character.</p><a class="button" href="/event/characters/${row.id}">View Character · Account required</a></main></body></html>`
}
const XML='<?xml version="1.0" encoding="UTF-8"?>\n',NS='http://www.sitemaps.org/schemas/sitemap/0.9'
export const renderIndex=data=>XML+`<sitemapindex xmlns="${NS}">${normalizeIndex(data).shards.map(s=>`<sitemap><loc>${SITE}/sitemap-characters-${s}.xml</loc></sitemap>`).join('')}</sitemapindex>`
export const renderShard=data=>XML+`<urlset xmlns="${NS}">${data.items.map(r=>`<url><loc>${SITE}/character-preview/${r.id}</loc></url>`).join('')}</urlset>`

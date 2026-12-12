// Shared stock contract for the publisher and R2-only edge. No live API fallback.
export const SITE = 'https://www.shadowerabook.site'
export const PREFIX = 'character-seo/v2/'
export const MAX_ROWS = 10000
export const MAX_BYTES = 16 * 1024 * 1024
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const SHARD = /^[0-9a-f]{2}$/
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const clean = (v,max) => {
 if(typeof v!=='string')return ''
 const text=v.replace(/\s+/gu,' ').trim()
 return CONTROL.test(text)?'':Array.from(text).slice(0,max).join('').trim()
}
const escape = v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export function shardKey(shard){if(!SHARD.test(shard))throw Error('INVALID_SHARD');return `${PREFIX}shards/${shard}.json`}
export const INDEX_KEY = `${PREFIX}index.json`
// Only trusted SQL snapshot fields enter the stock. Old name/story rows remain valid.
// Never forward a raw payload, biography, notes, gallery, profile URL or media grant.
export function projectCharacterPreview(row){
 if(typeof row?.id!=='string'||!UUID.test(row.id))throw Error('INVALID_ID')
 const name=clean(row.name,100),story=clean(row.story,200),author=clean(row.author,100)
 if(!name)throw Error('INVALID_NAME')
 const storyId=story&&typeof row.story_id==='string'&&UUID.test(row.story_id)?row.story_id:null
 return {id:row.id,name,...(story?{story}:{}),...(author?{author}:{}),...(storyId?{story_id:storyId}:{})}
}
export function normalizeStock(data,shard){
 if(!SHARD.test(shard)||data?.ok!==true||data.shard!==shard||typeof data.revision!=='string'||!/^[1-9]\d{0,18}$/.test(data.revision)||!Array.isArray(data.items)||data.items.length>MAX_ROWS)throw Error('INVALID_STOCK')
 const seen=new Set(),items=data.items.map(raw=>{
  const row=projectCharacterPreview(raw)
  if(!row.id.startsWith(shard)||seen.has(row.id))throw Error('INVALID_ID')
  seen.add(row.id);return row
 }).sort((a,b)=>a.id.localeCompare(b.id))
 return {ok:true,shard,revision:data.revision,items}
}
export function normalizeIndex(data){
 if(!Array.isArray(data?.shards)||data.shards.length>256||data.shards.some(s=>typeof s!=='string'||!SHARD.test(s))||new Set(data.shards).size!==data.shards.length)throw Error('INVALID_INDEX')
 return {shards:[...data.shards].sort()}
}
// Same public page for Google and humans. No app JS, images or background requests.
export function renderPreview(raw){
 const row=projectCharacterPreview(raw),name=escape(row.name),url=`${SITE}/character-preview/${row.id}`
 const author=row.author?`<p>Author: ${escape(row.author)}</p>`:''
 const story=row.story?`<p>Story: ${row.story_id?`<a href="/story/${row.story_id}">${escape(row.story)}</a>`:escape(row.story)}</p>`:''
 const description=escape(clean(`${row.name} — registered character on Shadow.${row.author?' Author: '+row.author+'.':''}${row.story?' Story: '+row.story:''}`,160))
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} | Shadow</title><meta name="description" content="${description}"><meta name="robots" content="max-snippet:160,max-image-preview:none"><link rel="canonical" href="${url}"><style>body{font:16px system-ui,sans-serif;max-width:38rem;margin:4rem auto;padding:0 1.2rem;line-height:1.6}a{color:inherit}h1{overflow-wrap:anywhere}.button{display:inline-block;padding:.7rem 1rem;border:1px solid;border-radius:.5rem}</style></head><body><header>Shadow</header><main><h1>${name}</h1><p>Registered character on Shadow.</p>${author}${story}<p>Sign in or create an account to explore this character.</p><a class="button" href="/event/characters/${row.id}">View Character · Account required</a></main></body></html>`
}
const XML='<?xml version="1.0" encoding="UTF-8"?>\n',NS='http://www.sitemaps.org/schemas/sitemap/0.9'
export const renderIndex=data=>XML+`<sitemapindex xmlns="${NS}">${normalizeIndex(data).shards.map(s=>`<sitemap><loc>${SITE}/sitemap-characters-${s}.xml</loc></sitemap>`).join('')}</sitemapindex>`
export const renderShard=data=>XML+`<urlset xmlns="${NS}">${data.items.map(r=>`<url><loc>${SITE}/character-preview/${r.id}</loc></url>`).join('')}</urlset>`

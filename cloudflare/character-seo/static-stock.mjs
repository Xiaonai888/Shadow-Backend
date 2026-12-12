// Shared stock contract for the publisher and R2-only edge. No live API fallback.
export const SITE = 'https://www.shadowerabook.site'
export const PREFIX = 'character-seo/v2/'
export const MAX_ROWS = 10000
export const MAX_BYTES = 16 * 1024 * 1024
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const SHARD = /^[0-9a-f]{2}$/
// Only the dedicated profile namespace is eligible; never gallery or temporary media.
const PROFILE_KEY = /^author-characters\/profile\/[a-zA-Z0-9_-]{1,128}\/[0-9]{10,17}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/
export const MAX_PROFILE_BYTES = 204800
export const validSeoProfileKey = value => typeof value === 'string' && PROFILE_KEY.test(value) && !/\s/u.test(value)
export const profilePath = id => UUID.test(id) ? `/character-preview/${id}/profile.webp` : null
export const TEXT_ROBOTS = 'index,follow,max-snippet:160,noimageindex,max-image-preview:none'
export const IMAGE_ROBOTS = 'index,follow,max-snippet:160,max-image-preview:standard'
export const hasPublicProfile = (row,enabled=false) => enabled === true && validSeoProfileKey(row?.profile_key)
export const robotsForCharacter = (row,enabled=false) => hasPublicProfile(row,enabled) ? IMAGE_ROBOTS : TEXT_ROBOTS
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
// profile_key is a private stock pointer from the explicit opt-in SQL projection.
// Never render the pointer, raw payload, biography, notes, gallery, profile URL or media grant.
export function projectCharacterPreview(row){
 if(typeof row?.id!=='string'||!UUID.test(row.id))throw Error('INVALID_ID')
 const name=clean(row.name,100),story=clean(row.story,200),author=clean(row.author,100)
 if(!name)throw Error('INVALID_NAME')
 const storyId=story&&typeof row.story_id==='string'&&UUID.test(row.story_id)?row.story_id:null
 return {id:row.id,name,...(story?{story}:{}),...(author?{author}:{}),...(storyId?{story_id:storyId}:{}),...(validSeoProfileKey(row.profile_key)?{profile_key:row.profile_key}:{})}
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
// Same public page for Google and humans. No app JS or API requests.
export function renderPreview(raw,imagesEnabled=false){
 const row=projectCharacterPreview(raw),name=escape(row.name),url=`${SITE}/character-preview/${row.id}`
 const image=hasPublicProfile(row,imagesEnabled)?`<img src="${profilePath(row.id)}" alt="${name}" width="200" decoding="async">`: ''
 const author=row.author?`<p>Author: ${escape(row.author)}</p>`:''
 const story=row.story?`<p>Story: ${row.story_id?`<a href="/story/${row.story_id}">${escape(row.story)}</a>`:escape(row.story)}</p>`:''
 const description=escape(clean(`${row.name} — registered character on Shadow.${row.author?' Author: '+row.author+'.':''}${row.story?' Story: '+row.story:''}`,160))
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} | Shadow</title><meta name="description" content="${description}"><meta name="robots" content="${robotsForCharacter(row,imagesEnabled)}"><link rel="canonical" href="${url}"><style>body{font:16px system-ui,sans-serif;max-width:38rem;margin:4rem auto;padding:0 1.2rem;line-height:1.6}a{color:inherit}h1{overflow-wrap:anywhere}.button{display:inline-block;padding:.7rem 1rem;border:1px solid;border-radius:.5rem}</style></head><body><header>Shadow</header><main><h1>${name}</h1>${image}<p>Registered character on Shadow.</p>${author}${story}<p>Sign in or create an account to explore this character.</p><a class="button" href="/event/characters/${row.id}">View Character · Account required</a></main></body></html>`
}
const XML='<?xml version="1.0" encoding="UTF-8"?>\n',NS='http://www.sitemaps.org/schemas/sitemap/0.9'
export const renderIndex=data=>XML+`<sitemapindex xmlns="${NS}">${normalizeIndex(data).shards.map(s=>`<sitemap><loc>${SITE}/sitemap-characters-${s}.xml</loc></sitemap>`).join('')}</sitemapindex>`
export function renderShard(data,imagesEnabled=false){
 const rows=data.items.map(projectCharacterPreview)
 const hasImages=rows.some(r=>hasPublicProfile(r,imagesEnabled))
 return XML+`<urlset xmlns="${NS}"${hasImages?' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"':''}>${rows.map(r=>`<url><loc>${SITE}/character-preview/${r.id}</loc>${hasPublicProfile(r,imagesEnabled)?`<image:image><image:loc>${SITE}${profilePath(r.id)}</image:loc></image:image>`:''}</url>`).join('')}</urlset>`
}

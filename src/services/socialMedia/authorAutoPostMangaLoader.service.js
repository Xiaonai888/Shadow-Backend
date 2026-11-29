const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=code=>Object.assign(new Error(code),{code})
const position=v=>Number.isSafeInteger(v)&&v>=0
function media(value){
 try{
  if(typeof value!=='string'||value.length>4096)throw new Error()
  const u=new URL(value)
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)throw new Error()
  return u.href
 }catch{throw fail('AUTHOR_AUTO_POST_MANGA_MEDIA_INVALID')}
}
export function createAuthorAutoPostMangaLoader({db}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_MANGA_DB_REQUIRED')
 return async function loadMangaPages({group,content}={}){
  const p=group?.content_percent
  if(!uuid.test(group?.id||'')||!uuid.test(group?.claim_id||'')||!uuid.test(group?.story_id||'')||!uuid.test(group?.episode_id||'')||group.story_id!==content?.story?.id||group.episode_id!==content?.episode?.id||String(content?.story?.story_type).toLowerCase()!=='manga'||!Number.isInteger(p)||p<10||p>100||p%10||typeof group.include_cover!=='boolean')throw fail('AUTHOR_AUTO_POST_MANGA_CONTEXT_INVALID')
  let response
  try{response=await db.rpc('author_auto_post_manga_pages_v1',{p_group:group.id,p_claim:group.claim_id})}catch{throw fail('AUTHOR_AUTO_POST_MANGA_DATABASE_FAILED')}
  if(response?.error)throw fail('AUTHOR_AUTO_POST_MANGA_DATABASE_FAILED')
  const data=response?.data
  if(data?.state!=='ok')throw fail(({stale:'AUTHOR_AUTO_POST_CONTEXT_CHANGED',missing:'AUTHOR_AUTO_POST_MANGA_UNAVAILABLE',limit:'AUTHOR_AUTO_POST_MANGA_LIMIT',empty_preview:'AUTHOR_AUTO_POST_MANGA_PREVIEW_EMPTY'})[data?.state]||'AUTHOR_AUTO_POST_MANGA_RESPONSE_INVALID')
  const {pages,total,selected}=data
  if(!Number.isInteger(total)||total<1||total>2000||!Array.isArray(pages)||pages.length!==total||selected!==Math.floor(total*p/100)||(!selected&&!group.include_cover))throw fail('AUTHOR_AUTO_POST_MANGA_RESPONSE_INVALID')
  const seen=new Set(),urls=new Set();let partCount=0
  return pages.map((row,i)=>{
   if(!position(row?.sort_order)||seen.has(row.sort_order)||(i&&pages[i-1].sort_order>=row.sort_order)||!Array.isArray(row.parts))throw fail('AUTHOR_AUTO_POST_MANGA_ORDER_INVALID')
   seen.add(row.sort_order)
   if(i>=selected){if(row.image_url!==null||row.parts.length)throw fail('AUTHOR_AUTO_POST_MANGA_PREVIEW_ISOLATION');return {sort_order:row.sort_order,image_url:null,parts:[]}}
   partCount+=row.parts.length
   if(partCount>2000)throw fail('AUTHOR_AUTO_POST_MANGA_LIMIT')
   const uniqueUrl=value=>{const url=media(value);if(urls.has(url))throw fail('AUTHOR_AUTO_POST_MANGA_MEDIA_DUPLICATE');urls.add(url);return url}
   if(!row.parts.length)return {sort_order:row.sort_order,image_url:uniqueUrl(row.image_url),parts:[]}
   const parts=row.parts.map((part,j)=>{if(!position(part?.part_index)||(j&&row.parts[j-1].part_index>=part.part_index))throw fail('AUTHOR_AUTO_POST_MANGA_ORDER_INVALID');return {part_index:part.part_index,image_url:uniqueUrl(part.image_url)}})
   return {sort_order:row.sort_order,image_url:null,parts}
  })
 }
}

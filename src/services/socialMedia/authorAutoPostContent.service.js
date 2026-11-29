const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const failure=code=>Object.assign(new Error(code),{code})
const units=s=>Array.from(segmenter.segment(s),x=>x.segment)
const text=v=>typeof v==='string'?v.trim():''
const image=v=>{try{const u=new URL(v);if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash)return u.href}catch{}throw failure('AUTHOR_AUTO_POST_MEDIA_INVALID')}
export function createAuthorAutoPostContent({plainText}={}){
 if(typeof plainText!=='function')throw new TypeError('AUTHOR_AUTO_POST_EXTRACTOR_REQUIRED')
 return function build({group,content,mangaPages}={}){
  const s=content?.story,e=content?.episode,p=group?.content_percent
  if(!uuid.test(s?.id||'')||!uuid.test(e?.id||'')||s.id!==group?.story_id||e.id!==group?.episode_id||!Number.isInteger(p)||p<10||p>100||p%10!==0||typeof group.include_cover!=='boolean'||!text(s.title))throw failure('AUTHOR_AUTO_POST_CONTENT_INVALID')
  const type=String(s.story_type||'novel').toLowerCase()
  const title=text(s.title),episodeTitle=text(e.title)||`EP ${e.episode_number??''}`.trim()
  const header=text(group.header_text),footer=text(group.footer_text)
  const photos=group.include_cover?[image(s.cover_url)]:[]
  let excerpt='',actualPercent=0
  if(type==='manga'){
   if(!Array.isArray(mangaPages)||!mangaPages.length||mangaPages.length>2000)throw failure('AUTHOR_AUTO_POST_MANGA_UNAVAILABLE')
   const ordered=[...mangaPages].sort((a,b)=>a.sort_order-b.sort_order)
   if(ordered.some(r=>!Number.isInteger(r?.sort_order)||r.sort_order<0)||new Set(ordered.map(r=>r.sort_order)).size!==ordered.length)throw failure('AUTHOR_AUTO_POST_MANGA_ORDER_INVALID')
   const count=Math.floor(ordered.length*p/100)
   for(const row of ordered.slice(0,count)){
    if(!Array.isArray(row.parts))throw failure('AUTHOR_AUTO_POST_MANGA_UNAVAILABLE')
    const parts=[...row.parts].sort((a,b)=>a.part_index-b.part_index)
    if(parts.some(x=>!Number.isInteger(x?.part_index)||x.part_index<0)||new Set(parts.map(x=>x.part_index)).size!==parts.length)throw failure('AUTHOR_AUTO_POST_MANGA_ORDER_INVALID')
    for(const item of parts.length?parts:[row])photos.push(image(item.image_url))
   }
   actualPercent=count/ordered.length*100
  }else{
   if(typeof e.content!=='string'||e.content.length>1000000)throw failure('AUTHOR_AUTO_POST_CONTENT_UNAVAILABLE')
   const clean=plainText(e.content)
   if(typeof clean!=='string'||!clean.trim())throw failure('AUTHOR_AUTO_POST_CONTENT_UNAVAILABLE')
   const chars=units(clean),count=Math.floor(chars.length*p/100)
   excerpt=chars.slice(0,count).join('').trimEnd()
   actualPercent=count/chars.length*100
  }
  const storyUrl=`https://www.shadowerabook.site/story/${s.id}`
  return {storyId:s.id,episodeId:e.id,language:s.story_language,storyType:type,title,episodeTitle,header,footer,excerpt,photos:[...new Set(photos)],storyUrl,requestedPercent:p,actualPercent,caption:[header,title,episodeTitle,excerpt,footer,storyUrl].filter(Boolean).join('\n\n')}
 }
}

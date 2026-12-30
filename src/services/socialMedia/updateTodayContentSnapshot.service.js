// Canonical, bounded content contract for Update Today fan-out.
// Only public promotional content is stored; never credentials or episode bodies.
const languages=new Set(['km','en','zh','ja','ko'])
const formats=new Set(['cover','short_preview','manga_preview'])
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function invalid(){throw new TypeError('SOCIAL_UPDATE_SNAPSHOT_INVALID')}
export function createUpdateTodayContentSnapshot(content,{storyId,episodeId,language}={}){
  if(!uuid.test(storyId||'')||!uuid.test(episodeId||'')||!languages.has(language)||content?.kind!=='update'||content.language!==language||!formats.has(content.format)||content.captionId!=null||typeof content.caption!=='string'||!content.caption.trim()||content.caption.length>1800||!Array.isArray(content.stories)||content.stories.length!==1||!Array.isArray(content.photos))invalid()
  const s=content.stories[0]
  if(s?.id!==storyId||s.episodeId!==episodeId||typeof s.title!=='string'||!s.title.trim()||s.title.length>100||s.url!==`https://www.shadowerabook.site/story/${storyId}`)invalid()
  if(content.format==='manga_preview'?(content.photos.length<3||content.photos.length>5):content.photos.length!==1)invalid()
  const photos=content.photos.map(value=>{
    if(typeof value!=='string'||value.length>4096)invalid()
    let u;try{u=new URL(value)}catch{invalid()}
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)invalid()
    return u.href
  })
  if(new Set(photos).size!==photos.length)invalid()
  return Object.freeze({version:1,language,kind:'update',format:content.format,caption:content.caption,captionId:null,stories:Object.freeze([Object.freeze({id:storyId,episodeId,title:s.title,url:s.url})]),photos:Object.freeze(photos)})
}
export function readUpdateTodayContentSnapshot(snapshot,identity){
  if(snapshot?.version!==1)invalid()
  return createUpdateTodayContentSnapshot(snapshot,identity)
}

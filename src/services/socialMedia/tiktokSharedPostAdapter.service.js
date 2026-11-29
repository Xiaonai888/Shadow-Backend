import {buildTikTokDraftMedia} from './tiktokPostingMedia.service.js'
import {tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const fail=code=>{throw tikTokQueueError(code)}
export function adaptTikTokPromotionPost({post,publicUrl}={}){
  if(post?.platform!=='facebook'||!['cover','short_preview','cover_group','manga_preview'].includes(post.format)||!['photo','carousel'].includes(post.mediaType)||!Array.isArray(post.photos)||!Array.isArray(post.storyIds)||!Array.isArray(post.episodeIds)||!post.storyIds.length||post.storyIds.length!==post.episodeIds.length||typeof post.caption!=='string'||!post.caption.trim())fail('SOCIAL_TIKTOK_PROMOTION_CONTENT_INVALID')
  return buildTikTokDraftMedia({source:'promotion',language:post.language,mediaType:'photo',title:'',description:post.caption,photos:post.photos},{publicUrl})
}
export function adaptTikTokEventPost({event,content,publicUrl}={}){
  if(!event||!content||content.event_id!==event.id||content.enabled!==true||!['active','paused','completed'].includes(event.status)||typeof event.name!=='string'||typeof content.message!=='string')fail('SOCIAL_TIKTOK_EVENT_CONTENT_INVALID')
  const base=String(publicUrl||'').replace(/\/+$/,'')
  if(typeof content.image_key!=='string'||!/^telegram-events\/images\/[A-Za-z0-9_-]{1,128}\/\d+-[a-f0-9-]{36}\.(jpg|webp)$/i.test(content.image_key)||content.image_url!==`${base}/${content.image_key}`)fail('SOCIAL_TIKTOK_EVENT_PHOTO_REQUIRED')
  const label=content.button_label??null,link=content.button_url??null
  if((label===null)!==(link===null))fail('SOCIAL_TIKTOK_EVENT_LINK_INVALID')
  if(link!==null){try{const u=new URL(link);if(u.protocol!=='https:'||u.username||u.password||typeof label!=='string'||!label.trim()||label.length>64||link.length>2048||/\s/.test(link))throw Error()}catch{fail('SOCIAL_TIKTOK_EVENT_LINK_INVALID')}}
  const description=[content.message.trim(),link===null?'':`${label.trim()}\n${link}`].filter(Boolean).join('\n\n')
  return buildTikTokDraftMedia({source:'event',language:content.language,mediaType:'photo',title:'',description,photos:[content.image_url]},{publicUrl})
}

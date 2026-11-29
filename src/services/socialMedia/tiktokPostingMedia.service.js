import {createHash} from 'node:crypto'
import {isIP} from 'node:net'
const fail=code=>{throw Object.assign(new Error(code),{code})}
const langs=new Set(['km','en','zh','ja','ko'])
function https(value) {
  try {
    if(typeof value!=='string'||value.length>2048||/[\s\\]/.test(value)||/%(?:2e|2f|5c|25)/i.test(value))throw Error()
    const u=new URL(value)
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||isIP(u.hostname)||!u.hostname.includes('.')||/\.(?:local|internal|localhost|test|invalid)$/.test(u.hostname)||u.href!==value)throw Error()
    return u
  }catch{fail('SOCIAL_TIKTOK_MEDIA_URL_INVALID')}
}
export function buildTikTokDraftMedia(input,{publicUrl}={}) {
  if(!input||!langs.has(input.language)||!['promotion','event'].includes(input.source)||!['photo','video'].includes(input.mediaType))fail('SOCIAL_TIKTOK_DRAFT_INVALID')
  let base
  try{base=https(String(publicUrl||'').replace(/\/+$/,'')+'/')}catch{fail('SOCIAL_TIKTOK_MEDIA_CONFIG_REQUIRED')}
  const media=value=>{
    const u=https(value)
    if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname)||u.pathname===base.pathname)fail('SOCIAL_TIKTOK_MEDIA_OUTSIDE_VERIFIED_PREFIX')
    const pattern=input.mediaType==='photo'?/\.(?:jpe?g|webp)$/i:/\.(?:mp4|mov|webm)$/i
    if(!pattern.test(u.pathname))fail('SOCIAL_TIKTOK_MEDIA_FORMAT_INVALID')
    return u.href
  }
  if(typeof input.title!=='string'||input.title.length>90||typeof input.description!=='string'||input.description.length>4000)fail('SOCIAL_TIKTOK_CAPTION_INVALID')
  if(input.mediaType==='video'){
    if(input.title||input.description)fail('SOCIAL_TIKTOK_VIDEO_CAPTION_EDIT_IN_APP')
    if(input.photos!==undefined)fail('SOCIAL_TIKTOK_DRAFT_INVALID')
    return Object.freeze({language:input.language,source:input.source,mediaType:'video',title:'',description:'',videoUrl:media(input.videoUrl)})
  }
  if(input.videoUrl!==undefined||!Array.isArray(input.photos)||input.photos.length<1||input.photos.length>35)fail('SOCIAL_TIKTOK_PHOTO_COUNT_INVALID')
  const photos=input.photos.map(media)
  if(new Set(photos).size!==photos.length)fail('SOCIAL_TIKTOK_PHOTO_DUPLICATE')
  const cover=input.coverIndex??0
  if(!Number.isInteger(cover)||cover<0||cover>=photos.length)fail('SOCIAL_TIKTOK_PHOTO_COVER_INVALID')
  return Object.freeze({language:input.language,source:input.source,mediaType:'photo',title:input.title,description:input.description,photos:Object.freeze(photos),coverIndex:cover})
}
export function tikTokDraftDigest(accountId,media) {
  if(typeof accountId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId))fail('SOCIAL_TIKTOK_ACCOUNT_INVALID')
  return createHash('sha256').update(JSON.stringify([accountId,media])).digest('hex')
}

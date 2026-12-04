import { AutoPostError, requireUUID } from './validation.service.js'
const fail=code=>{throw new AutoPostError(code,400)}
const remote=(id)=>typeof id==='string'&&/^\d{1,40}(?:_\d{1,40})?$/.test(id)
const uncertain=()=>Object.assign(new Error('AAP_SEND_UNCONFIRMED'),{uncertain:true})
export function validatePublishJob(job,publicOrigin){
  requireUUID(job?.postId);requireUUID(job?.claimId)
  if(!['km','en'].includes(job.language)||!['facebook','telegram'].includes(job.platform)||typeof job.content!=='string'||job.content.length>10000||/[\u0E00-\u0E7F\x00]/u.test(job.content)||!Array.isArray(job.media)||job.media.length>5||(!job.content.trim()&&!job.media.length))fail('AAP_INVALID_PAYLOAD')
  let base; if(job.media.length){try{const u=new URL(publicOrigin);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error();base=u.origin}catch{fail('AAP_MEDIA_UNAVAILABLE')}}
  const photos=job.media.map(m=>{if(typeof m?.key!=='string'||!/^admin-auto-post\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/\d+-[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(m.key)||m.url!==`${base}/${m.key}`)fail('AAP_INVALID_MEDIA');return m.url})
  if(new Set(photos).size!==photos.length)fail('AAP_INVALID_MEDIA')
  if(job.platform==='telegram'&&job.content.length>(photos.length?1024:4096))fail('AAP_TELEGRAM_TEXT_LIMIT')
  return {caption:job.content,photos}
}
// Reuse existing authenticated transports; no download or server upload of image bytes.
export function createAdminAutoPostPublisher({metaRequest,telegramRequest,publicOrigin}={}){
  if(typeof metaRequest!=='function'||typeof telegramRequest!=='function')throw new TypeError('AAP_PUBLISHER_DEPENDENCIES')
  return async function publish(job,credentials,{check=async()=>{}}={}){
    const {caption,photos}=validatePublishJob(job,typeof publicOrigin==='function'?publicOrigin():publicOrigin)
    const {externalId,token}=credentials||{}
    if(typeof token!=='string'||!token||/\s/.test(token))fail('AAP_DESTINATION_NOT_READY')
    if(job.platform==='facebook'){
      if(!/^\d{1,40}$/.test(externalId)||job.type!=='page')fail('AAP_DESTINATION_NOT_READY')
      const send=(edge,params)=>metaRequest({path:`${externalId}/${edge}`,token,method:'POST',params})
      if(!photos.length){await check();const r=await send('feed',{message:caption,published:'true'});if(!remote(r?.id))throw uncertain();return r.id}
      if(photos.length===1){await check();const r=await send('photos',{url:photos[0],caption,published:'true'});if(!remote(r?.post_id))throw uncertain();return r.post_id}
      const ids=[]
      for(const url of photos){await check();const r=await send('photos',{url,published:'false',temporary:'true'});if(typeof r?.id!=='string'||!/^\d{1,40}$/.test(r.id)||ids.includes(r.id))throw uncertain();ids.push(r.id)}
      const params={message:caption,published:'true'};ids.forEach((id,i)=>{params[`attached_media[${i}]`]=JSON.stringify({media_fbid:id})})
      await check();const r=await send('feed',params);if(!remote(r?.id))throw uncertain();return r.id
    }
    if(!/^-[1-9]\d{0,15}$/.test(externalId)||!Number.isSafeInteger(Number(externalId))||!['channel','group'].includes(job.type))fail('AAP_DESTINATION_NOT_READY')
    const chat_id=externalId,method=photos.length===0?'sendMessage':photos.length===1?'sendPhoto':'sendMediaGroup'
    const body=photos.length===0?{chat_id,text:caption,link_preview_options:{is_disabled:true}}:photos.length===1?{chat_id,photo:photos[0],caption}:{chat_id,media:photos.map((media,i)=>({type:'photo',media,...(i===0?{caption}:{})}))}
    await check();const r=await telegramRequest({token,method,body}),rows=photos.length>1?r:[r]
    if(!Array.isArray(rows)||rows.length!==Math.max(1,photos.length)||rows.some(x=>!Number.isSafeInteger(x?.message_id)||x.message_id<=0||String(x.chat?.id)!==chat_id)||new Set(rows.map(x=>x.message_id)).size!==rows.length)throw uncertain()
    return `${chat_id}:${rows.map(x=>x.message_id).join(',')}`
  }
}

export class EventSocialPublishError extends Error {
  constructor(code,{uncertain=false}={}){super(code);this.code=code;this.uncertain=uncertain}
}
const fail=code=>{throw new EventSocialPublishError(code)}
const platforms=new Set(['facebook','instagram','threads'])
const chars=value=>Array.from(value).length
function buttonLink(value){
  try{
    const url=new URL(value)
    if(typeof value!=='string'||value.length>2048||url.protocol!=='https:'||url.username||url.password||/\s/.test(value))throw new Error()
    return url.href
  }catch{fail('EVENT_SOCIAL_BUTTON_URL_INVALID')}
}
export function buildEventSocialPost(job,{publicUrl}={}){
  const platform=job?.platform
  if(!platforms.has(platform)||!['km','en','zh','ja','ko'].includes(job.language)||typeof job.message!=='string'||chars(job.message)>4000)fail('EVENT_SOCIAL_CONTENT_INVALID')
  const key=job.image_key??null,url=job.image_url??null
  if((key===null)!==(url===null))fail('EVENT_SOCIAL_IMAGE_INVALID')
  let imageUrl=null
  if(key!==null){
    if(typeof key!=='string'||!/^telegram-events\/images\/[A-Za-z0-9_-]{1,128}\/\d+-[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key))fail('EVENT_SOCIAL_IMAGE_INVALID')
    let base
    try{base=new URL(String(publicUrl||'').trim().replace(/\/+$/,''));if(base.protocol!=='https:'||base.username||base.password||base.port||base.search||base.hash||!base.hostname.includes('.'))throw new Error()}catch{fail('EVENT_SOCIAL_MEDIA_CONFIG_REQUIRED')}
    if(url!==`${base.href.replace(/\/+$/,'')}/${key}`)fail('EVENT_SOCIAL_IMAGE_INVALID')
    if(platform==='instagram'&&!key.endsWith('.jpg'))fail('EVENT_SOCIAL_IG_JPEG_REQUIRED')
    if(key.endsWith('.webp'))fail('EVENT_SOCIAL_IMAGE_CONVERSION_REQUIRED')
    imageUrl=url
  }
  const label=job.button_label??null,link=job.button_url??null
  if((label===null)!==(link===null)||label!==null&&(typeof label!=='string'||!label.trim()||chars(label)>64))fail('EVENT_SOCIAL_BUTTON_INVALID')
  if(!job.message.trim()&&!imageUrl)fail('EVENT_SOCIAL_CONTENT_EMPTY')
  if(platform==='instagram'&&!imageUrl)fail('EVENT_SOCIAL_IG_IMAGE_REQUIRED')
  const caption=[job.message.trim(),link===null?'':`${label.trim()}\n${buttonLink(link)}`].filter(Boolean).join('\n\n')
  if(platform==='threads'&&chars(caption)>500||platform==='instagram'&&chars(caption)>2200)fail('EVENT_SOCIAL_CAPTION_TOO_LONG')
  return Object.freeze({platform,caption,imageUrl})
}

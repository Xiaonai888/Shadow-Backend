import {tiktokTokenRuntimeEnabled} from './tiktokTokenRuntime.service.js'
export function tikTokPostingPublicUrl(env=process.env){
  try{
    const raw=env.R2_PUBLIC_URL
    if(typeof raw!=='string'||raw.length>2048||/[\s\\]/.test(raw))return null
    const url=new URL(raw)
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||!url.hostname.includes('.')||/%(?:2e|2f|5c|25)/i.test(raw))return null
    return url.href.replace(/\/+$/,'')
  }catch{return null}
}
export function tikTokPostingRuntimeEnabled(env=process.env){
  return env.SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED==='true'&&tiktokTokenRuntimeEnabled(env)&&tikTokPostingPublicUrl(env)!==null
}

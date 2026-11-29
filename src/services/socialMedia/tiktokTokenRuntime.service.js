export function tiktokTokenRuntimeEnabled(env=process.env){
  if(env.SOCIAL_TIKTOK_REFRESH_ENABLED!=='true'||env.SOCIAL_TIKTOK_OAUTH_ENABLED!=='true'||env.SOCIAL_OAUTH_ADMIN_ENABLED!=='true'||env.SOCIAL_PROMOTION_ADMIN_ENABLED!=='true'||!/^[A-Za-z0-9_-]{1,128}$/.test(env.SOCIAL_TIKTOK_CLIENT_KEY||'')||!/^[\x21-\x7e]{1,8192}$/.test(env.SOCIAL_TIKTOK_CLIENT_SECRET||'')||!/^[a-fA-F0-9]{64}$/.test(env.SOCIAL_MEDIA_TOKEN_KEY||''))return false
  try{const url=new URL(env.SOCIAL_TIKTOK_OAUTH_REDIRECT_URI);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&url.href===env.SOCIAL_TIKTOK_OAUTH_REDIRECT_URI}catch{return false}
}
export function createTikTokTokenRuntime({env=process.env,initialize,onError=()=>{},setTimer=setTimeout,clearTimer=clearTimeout}={}){
  if(![initialize,onError,setTimer,clearTimer].every(fn=>typeof fn==='function'))throw new TypeError('SOCIAL_TIKTOK_RUNTIME_DEPENDENCIES')
  let started=false,running=false,timer=null,version=0,maintenance=null
  const report=()=>{try{onError({code:'SOCIAL_TIKTOK_REFRESH_RUNTIME_FAILED'})}catch{}}
  async function tick(){
    if(!tiktokTokenRuntimeEnabled(env))return {state:'disabled'}
    if(running)return {state:'busy'}
    running=true
    const revision=version
    try{
      if(!maintenance){const candidate=await initialize();if(typeof candidate?.run!=='function')throw new Error();maintenance=candidate}
      if(revision!==version||!tiktokTokenRuntimeEnabled(env))return {state:'disabled'}
      return await maintenance.run()
    }catch{report();return {state:'failed'}}finally{running=false}
  }
  function schedule(delay,revision){
    timer=setTimer(async()=>{
      if(!started||revision!==version)return
      timer=null
      try{await tick()}finally{if(started&&revision===version){if(tiktokTokenRuntimeEnabled(env))schedule(600000,revision);else started=false}}
    },delay)
    timer?.unref?.()
  }
  return Object.freeze({tick,start(){if(started||!tiktokTokenRuntimeEnabled(env))return false;started=true;schedule(60000,++version);return true},stop(){started=false;version++;if(timer!==null)clearTimer(timer);timer=null}})
}
const report=({code})=>console.error('SOCIAL_TIKTOK_TOKEN_RUNTIME_ERROR',/^SOCIAL_[A-Z0-9_]{1,90}$/.test(code||'')?code:'SOCIAL_TIKTOK_RUNTIME_UNKNOWN')
const runtime=createTikTokTokenRuntime({onError:report,async initialize(){
  const [{supabase},{createTikTokOAuth},{tiktokOAuthConfig},{encryptTikTokTokens,decryptTikTokTokens},{createTikTokTokenMaintenance}]=await Promise.all([import('../../config/supabase.js'),import('./tiktokOAuth.service.js'),import('./tiktokOAuthTransport.service.js'),import('./tiktokTokenVault.service.js'),import('./tiktokTokenMaintenance.service.js')])
  return createTikTokTokenMaintenance({db:supabase,oauth:createTikTokOAuth(),clientKey:()=>tiktokOAuthConfig().clientKey,encrypt:encryptTikTokTokens,decrypt:decryptTikTokTokens,onError:report})
}})
export const startTikTokTokenMaintenance=()=>runtime.start()
export const stopTikTokTokenMaintenance=()=>runtime.stop()

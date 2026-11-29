import {tikTokPostingRuntimeEnabled} from './tiktokPostingRuntimeConfig.service.js'
export function createTikTokPostingRuntime({env=process.env,initialize,onError=()=>{},setTimer=setTimeout,clearTimer=clearTimeout}={}){
  if(![initialize,onError,setTimer,clearTimer].every(fn=>typeof fn==='function'))throw TypeError('SOCIAL_TIKTOK_POST_RUNTIME_DEPENDENCIES')
  let started=false,running=false,timer=null,generation=0,pending=false,failures=0,integration=null
  const enabled=()=>tikTokPostingRuntimeEnabled(env)
  function report(){try{onError({code:'SOCIAL_TIKTOK_POST_RUNTIME_FAILED'})}catch{}}
  async function getIntegration(){
    if(!integration){integration=Promise.resolve().then(initialize).then(value=>{if(typeof value?.runWorker!=='function')throw Error('SOCIAL_TIKTOK_POST_RUNTIME_INVALID');return value}).catch(error=>{integration=null;throw error})}
    return integration
  }
  function schedule(delay){
    if(!started||!enabled())return
    if(timer!==null)clearTimer(timer)
    const revision=generation
    timer=setTimer(()=>{if(revision!==generation||!started)return;timer=null;void tick()},delay)
    timer?.unref?.()
  }
  async function tick(){
    if(!started||!enabled())return {state:'disabled'}
    if(running){pending=true;return {state:'busy'}}
    running=true
    const revision=generation
    let delay=120000
    try{
      const instance=await getIntegration()
      if(!started||generation!==revision||!enabled())return {state:'disabled'}
      const result=await instance.runWorker()
      failures=0
      delay=result?.state==='idle'||result?.state==='disabled'?120000:5000
      return result
    }catch{failures=Math.min(5,failures+1);delay=Math.min(600000,30000*2**failures);report();return {state:'failed'}}finally{
      running=false
      if(started&&enabled()){const wake=pending&&failures===0;pending=false;schedule(wake?1000:delay)}else{pending=false;started=false}
    }
  }
  return Object.freeze({getIntegration,tick,start(){if(started||!enabled())return false;started=true;generation++;failures=0;schedule(1000);return true},wake(){if(!started||!enabled())return false;if(running)pending=true;else if(!failures)schedule(1000);return true},stop(){started=false;generation++;pending=false;if(timer!==null)clearTimer(timer);timer=null}})
}
const report=({code})=>console.error('SOCIAL_TIKTOK_POST_RUNTIME_ERROR',/^SOCIAL_[A-Z0-9_]{1,90}$/.test(code||'')?code:'SOCIAL_TIKTOK_POST_RUNTIME_UNKNOWN')
const runtime=createTikTokPostingRuntime({onError:report,async initialize(){
  const [{supabase},{decryptTikTokTokens},{createTikTokPostingIntegration}]=await Promise.all([import('../../config/supabase.js'),import('./tiktokTokenVault.service.js'),import('./tiktokPostingIntegration.service.js')])
  return createTikTokPostingIntegration({db:supabase,decrypt:decryptTikTokTokens,onError:report})
}})
export const startTikTokPostingRuntime=()=>runtime.start()
export const stopTikTokPostingRuntime=()=>runtime.stop()
export const wakeTikTokPostingRuntime=()=>runtime.wake()
export const getTikTokPostingIntegration=()=>runtime.getIntegration()

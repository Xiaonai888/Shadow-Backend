import {createEventAdmin} from './admin.service.js'
import {createEventManual} from './manual.service.js'
import {createEventQueue,safeEventError} from './queue.service.js'
import {createEventWorker} from './worker.service.js'
import {createEventScheduler} from './scheduler.service.js'
import {sendEventTelegram} from './telegram.service.js'
import {createEventDestinationVerifier} from './destinations.service.js'

async function loadSocialRuntime(options){
  const {createEventSocialRuntime}=await import('./socialEventRuntime.service.js')
  return createEventSocialRuntime(options)
}
export function createTelegramEventRuntime({db,env=process.env,send=sendEventTelegram,clock=Date.now,onError=()=>{},destinationFetch=globalThis.fetch,socialFactory=loadSocialRuntime}={}) {
  const token=()=>String(env.TELEGRAM_EVENT_BOT_TOKEN||'').trim()
  const tokenConfigured=()=>/^\d+:[A-Za-z0-9_-]+$/.test(token())
  const enabled=()=>env.TELEGRAM_EVENT_ENABLED==='true'&&tokenConfigured()
  const socialEnabled=()=>enabled()&&env.TELEGRAM_EVENT_SOCIAL_ENABLED==='true'
  const report=event=>{try {onError({...event,message:safeEventError(event?.message)})} catch {}}
  const telegramQueue=createEventQueue(db)
  const telegramWorker=createEventWorker({queue:telegramQueue,token,send,onError:report})
  let socialRuntime=null,socialDue=null,socialRetryAt=0
  const queue={
    async prepare(){
      if(!socialEnabled())return telegramQueue.prepare()
      const result=await db.rpc('telegram_event_prepare_v8',{p_social:true})
      if(result?.error||!Number.isSafeInteger(result?.data)||result.data<0)throw new Error('EVENT_SCHEDULER_PREPARE_FAILED')
      return result.data
    },
    async nextDue(){
      const telegramDue=await telegramQueue.nextDue()
      if(!socialEnabled()||socialDue===null)return telegramDue
      if(telegramDue===null)return socialDue
      if(!Number.isFinite(Date.parse(telegramDue))||!Number.isFinite(Date.parse(socialDue)))throw new Error('Invalid next event due time')
      return Date.parse(telegramDue)<=Date.parse(socialDue)?telegramDue:socialDue
    }
  }
  const worker={async run(){
    const result=await telegramWorker.run()
    if(!socialEnabled()){socialDue=null;socialRetryAt=0;return result}
    if(clock()<socialRetryAt){socialDue=new Date(socialRetryAt).toISOString();return result}
    try{
      if(!socialRuntime)socialRuntime=await socialFactory({db,env,clock,onError:report})
      if(typeof socialRuntime?.tick!=='function')throw new Error('EVENT_SOCIAL_RUNTIME_INVALID')
      if(!socialEnabled())return result
      const state=await socialRuntime.tick()
      if(!state||state.nextDue!==null&&!Number.isFinite(Date.parse(state.nextDue)))throw new Error('EVENT_SOCIAL_RUNTIME_RESULT_INVALID')
      socialDue=state.nextDue;socialRetryAt=0
    }catch{
      socialRuntime=null;socialRetryAt=clock()+60000;socialDue=new Date(socialRetryAt).toISOString()
      report({code:'EVENT_SOCIAL_RUNTIME_FAILED',message:'EVENT_SOCIAL_RUNTIME_FAILED'})
    }
    return result
  }}
  const scheduler=createEventScheduler({queue,worker,enabled,clock,onError:report})
  const wake=()=>scheduler.wake()
  const options={tokenConfigured,runtimeEnabled:enabled,socialEnabled,wake}
  const verifyDestinations=createEventDestinationVerifier({token,fetchImpl:destinationFetch})
  const admin=createEventAdmin(db,{...options,publicUrl:env.R2_PUBLIC_URL,verifyDestinations})
  const postNow=createEventManual(db,options)
  return Object.freeze({admin,postNow,tokenConfigured,enabled,socialEnabled,start:()=>scheduler.start(),wake,stop:()=>scheduler.stop(),tick:()=>scheduler.tick()})
}

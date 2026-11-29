import {createEventSocialQueue} from './socialEventQueue.service.js'
import {createEventSocialWorker} from './socialEventWorker.service.js'
import {createEventSocialPublisher} from './socialEventPublisher.service.js'
import {createEventMetaPublisher} from './socialEventMetaPublisher.service.js'
import {createEventThreadsPublisher} from './socialEventThreadsPublisher.service.js'
import {requestMetaGraph} from '../socialMedia/metaGraphTransport.service.js'
import {publishInstagramContainer} from '../socialMedia/instagramPromotionPublisher.service.js'
import {createThreadsGraph} from '../socialMedia/threadsGraphTransport.service.js'
import {createThreadsPromotionPublisher} from '../socialMedia/threadsPromotionPublisher.service.js'
import {decryptSocialToken} from '../socialMedia/tokenVault.service.js'
export function createEventSocialRuntime({db,env=process.env,clock=Date.now,onError=()=>{},fetchImpl=globalThis.fetch,publisher=null}={}){
  const enabled=()=>env.TELEGRAM_EVENT_SOCIAL_ENABLED==='true'
  const queue=createEventSocialQueue(db)
  const meta=createEventMetaPublisher({requestMetaGraph:input=>requestMetaGraph({...input,fetchImpl}),publishInstagramContainer:input=>publishInstagramContainer({...input,fetchImpl})})
  const threads=createEventThreadsPublisher({requestThreadsGraph:createThreadsGraph({env,fetchImpl}),publishThreadsContainer:createThreadsPromotionPublisher({env,fetchImpl}).publish})
  const actual=publisher??createEventSocialPublisher({meta,threads,decryptToken:decryptSocialToken,publicUrl:env.R2_PUBLIC_URL,clock})
  const worker=createEventSocialWorker({queue,publisher:actual,enabled,onError})
  return Object.freeze({enabled,async tick(){
    if(!enabled())return {state:'disabled',nextDue:null}
    await queue.prepare()
    const result=await worker.run()
    return {...result,nextDue:await queue.nextDue()}
  }})
}

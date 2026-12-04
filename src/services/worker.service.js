import { AutoPostError } from './validation.service.js'
// Durable DB claim precedes each external send. Only a confirmed failure may be retried.
const safeCode=(e,fallback)=>typeof e?.code==='string'&&/^AAP_[A-Z0-9_]{1,90}$/.test(e.code)?e.code:fallback
export function createAdminAutoPostWorker({store,credentials,publish,enabled=()=>false,onError=()=>{}}={}){
  if(!store?.claim||!store?.finish||!store?.expireClaims||![credentials,publish,enabled,onError].every(x=>typeof x==='function'))throw new TypeError('AAP_WORKER_DEPENDENCIES')
  let running=false
  const report=code=>{try{onError(code)}catch{}}
  return Object.freeze({async tick(){
    if(running||enabled()!==true)return false;running=true
    try{
      await store.expireClaims();if(enabled()!==true)return false
      const job=await store.claim();if(!job)return false
      let outcome,creds,entered=false
      const check=async()=>{if(enabled()!==true)throw new AutoPostError('AAP_PUBLISHING_UNAVAILABLE',409)}
      try{await check();creds=await credentials(job);await check();entered=true
        const remoteId=await publish(job,creds,{check});outcome={outcome:'published',remoteId}
      }catch(e){
        // Known local rejection or explicit provider 4xx only. Unknown exceptions are not replayable.
        const definite=!entered||e instanceof AutoPostError||e?.definite===true||(e?.uncertain===false&&[400,401,403,404].includes(e?.status))
        outcome=definite?{outcome:'failed',errorCode:safeCode(e,'AAP_PROVIDER_REJECTED')}:{outcome:'unknown',errorCode:'AAP_SEND_UNCONFIRMED'}
      }
      // Never call publish again if saving confirmation fails. Claim expiry handles reconciliation.
      try{await store.finish(job,outcome)}catch{report('AAP_FINISH_FAILED');return false}
      return true
    }catch{report('AAP_WORKER_FAILED');return false}finally{running=false}
  }})
}

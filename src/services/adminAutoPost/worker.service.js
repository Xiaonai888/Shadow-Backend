import { AutoPostError } from './validation.service.js'
import {countAdminAutoPost as count,observeAdminAutoPostFinish} from './diagnostics.service.js'
// Durable DB claim precedes each external send. Only a confirmed failure may be retried.
const safeCode=(e,fallback)=>typeof e?.code==='string'&&/^AAP_[A-Z0-9_]{1,90}$/.test(e.code)?e.code:fallback
const EXPIRY_CHECK_MS=120000
export function createAdminAutoPostWorker({store,credentials,publish,enabled=()=>false,onError=()=>{},clock=Date.now}={}){
  if(!store?.claim||!store?.finish||!store?.expireClaims||![credentials,publish,enabled,onError,clock].every(x=>typeof x==='function'))throw new TypeError('AAP_WORKER_DEPENDENCIES')
  let running=false,lastEmptyExpiryCheck=null
  const report=code=>{try{onError(code)}catch{}}
  return Object.freeze({async tick(){
    count('worker.tick')
    if(running){count('worker.busy');return false}
    if(enabled()!==true){count('worker.disabled');return false}
    running=true
    let dbStage=null
    try{
      const now=clock()
      // The DB considers claims stale after 15 minutes. A confirmed empty sweep
      // can be reused for 2 minutes; nonempty/failed sweeps are never cached.
      if(lastEmptyExpiryCheck===null||!Number.isFinite(now)||now<lastEmptyExpiryCheck||now-lastEmptyExpiryCheck>=EXPIRY_CHECK_MS){
        lastEmptyExpiryCheck=null
        dbStage='expiry'
        count('worker.expiry.call')
        const expired=await store.expireClaims()
        dbStage=null
        count(expired===0?'worker.expiry.empty':Number.isInteger(expired)&&expired>0?'worker.expiry.nonempty':'worker.expiry.other')
        if(expired===0&&Number.isFinite(now))lastEmptyExpiryCheck=now
      }else count('worker.expiry.cache_hit')
      if(enabled()!==true){count('worker.disabled_after_expiry');return false}
      dbStage='claim'
      count('worker.claim.call')
      const job=await store.claim()
      dbStage=null
      count(job?'worker.claim.claimed':'worker.claim.empty')
      if(!job)return false
      let outcome,creds,entered=false,credentialPending=false
      const check=async()=>{if(enabled()!==true)throw new AutoPostError('AAP_PUBLISHING_UNAVAILABLE',409)}
      try{await check()
        credentialPending=true;count('worker.credentials.call')
        creds=await credentials(job)
        credentialPending=false;count('worker.credentials.ok')
        await check();entered=true
        count('worker.publish.call')
        const remoteId=await publish(job,creds,{check});count('worker.publish.ok');outcome={outcome:'published',remoteId}
      }catch(e){
        if(credentialPending)count('worker.credentials.error')
        if(entered)count('worker.publish.error')
        // Known local rejection or explicit provider 4xx only. Unknown exceptions are not replayable.
        const definite=!entered||e instanceof AutoPostError||e?.definite===true||(e?.uncertain===false&&[400,401,403,404].includes(e?.status))
        outcome=definite?{outcome:'failed',errorCode:safeCode(e,'AAP_PROVIDER_REJECTED')}:{outcome:'unknown',errorCode:'AAP_SEND_UNCONFIRMED'}
      }
      count('worker.outcome.'+outcome.outcome)
      // Never call publish again if saving confirmation fails. Claim expiry handles reconciliation.
      count('worker.finish.call')
      try{const result=await store.finish(job,outcome);observeAdminAutoPostFinish(result,outcome.outcome)}catch{count('worker.finish.error');report('AAP_FINISH_FAILED');return false}
      return true
    }catch{
      if(dbStage==='expiry')count('worker.expiry.error')
      if(dbStage==='claim')count('worker.claim.error')
      count('worker.error');report('AAP_WORKER_FAILED');return false
    }finally{running=false}
  }})
}

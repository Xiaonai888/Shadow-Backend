import { createShadowQaIndex } from './shadowQaIndex.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const unavailable=()=>shadowAiError('SHADOW_AI_QA_UNAVAILABLE','Published Q&A knowledge is unavailable',503)
// Per-process, demand-driven cache. Publishing and rollback invalidate locally.
// Other instances refresh on expiry; no background polling or Word reads.
export function createShadowQaCache({readSnapshot,now=Date.now,ttlMs=900000,retryMs=15000}={}){
  if(typeof readSnapshot!=='function'||typeof now!=='function'||!Number.isInteger(ttlMs)||ttlMs<1000||ttlMs>900000||!Number.isInteger(retryMs)||retryMs<1000||retryMs>60000)throw new TypeError('Invalid Q&A cache configuration')
  let index=null,expiresAt=0,retryAt=0,generation=0,pending=null
  return Object.freeze({
    invalidate(){generation++;index=null;expiresAt=0;retryAt=0;pending=null},
    async getIndex(){
      if(index&&now()<expiresAt)return index
      if(pending)return pending
      if(now()<retryAt)throw unavailable()
      index=null
      const revision=generation
      const operation=Promise.resolve().then(readSnapshot).then(snapshot=>{
        const next=createShadowQaIndex(snapshot)
        if(revision!==generation)throw unavailable()
        index=next;expiresAt=now()+ttlMs;retryAt=0
        return index
      }).catch(()=>{
        if(revision===generation){index=null;expiresAt=0;retryAt=now()+retryMs}
        throw unavailable()
      }).finally(()=>{if(pending===operation)pending=null})
      pending=operation
      return operation
    },
  })
}

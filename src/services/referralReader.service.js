import { ReferralError, requireReady, verifiedActor, referralCode, pageNumber, historyKind, paged, transferAmount, requestKey } from './referralPolicy.service.js'
import { createReferralRepository } from './referralRepository.service.js'
import { createReferralCache } from './referralCache.service.js'
// Dependency contract: withTransaction(fn) invokes fn({execute, ...trusted DB
// context}) in one transaction; it must roll back on error. Auth adapter supplies
// canonical verified userId; checkBindingEligibility locks/validates canonical
// identity, policy and risk state inside that transaction before binding.
// Defaults remain disabled. No routes registered and no existing files modified.
export function createReferralReaderService({ready=false,authenticate,execute,withTransaction,checkBindingEligibility,sharedCache,atomicTransfer}={}) {
  const cache = createReferralCache(sharedCache)
  const auth = async context => { requireReady(ready); return verifiedActor(authenticate,context) }
  const repo = ()=>createReferralRepository(execute)
  const tx = fn => { if (typeof withTransaction !== 'function') throw new ReferralError('REFERRAL_NOT_READY',503); return withTransaction(fn) }
  return Object.freeze({
    async overview(context) { const u=await auth(context); const db=repo(); await db.requireEnabled(); return db.overview(u) },
    async ensureCode(context) {
      const u=await auth(context); const db=repo(); await db.requireEnabled()
      const cached=await cache.getCode(u); if(cached) return {code:cached}
      const code=referralCode(await db.ensureCode(u)); await cache.setCode(u,code); return {code}
    },
    async bind(context,{code,consent}={}) {
      const u=await auth(context); const c=referralCode(code)
      if (consent!==true) throw new ReferralError('REFERRAL_EXPLICIT_CONSENT_REQUIRED')
      if (typeof checkBindingEligibility !== 'function') throw new ReferralError('REFERRAL_NOT_READY',503)
      return tx(async t=>{
        const db=createReferralRepository(t.execute); await db.requireEnabled()
        const decision=await checkBindingEligibility(t,u,c)
        if(decision!==true) throw new ReferralError('REFERRAL_BINDING_NOT_ELIGIBLE',403)
        const r=await db.bind(u,c)
        return {linkedAt:r.linked_at,expiresAt:r.expires_at,everBound:true}
      })
    },
    async readers(context,page=1) { const u=await auth(context); const p=pageNumber(page); const db=repo(); await db.requireEnabled(); return paged(await db.readers(u,p),p) },
    async history(context,page=1,kind=null) { const u=await auth(context); const p=pageNumber(page); const db=repo(); return paged(await db.history(u,p,historyKind(kind)),p) },
    async rewards(context,page=1) { const u=await auth(context); const p=pageNumber(page); return paged(await repo().rewards(u,p),p) },
    async transfer(context,{diamonds,key}={}) {
      const u=await auth(context); const amount=transferAmount(diamonds); const id=requestKey(key)
      // Never call the referral debit alone. Adapter must debit Referral and
      // credit Reader Wallet once in the SAME DB transaction, with source tracking.
      if (typeof atomicTransfer !== 'function') throw new ReferralError('REFERRAL_TRANSFER_NOT_READY',503)
      return tx(async t=>{ await createReferralRepository(t.execute).requireEnabled(); return atomicTransfer(t,{userId:u,diamonds:amount,requestKey:id}) })
    },
  })
}

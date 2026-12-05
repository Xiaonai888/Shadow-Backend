import { ReferralError, requireUuid, requireReady, verifiedActor, referralCode, pageNumber, historyKind, paged, transferAmount, requestKey } from './referralPolicy.service.js'
import { createReferralRepository } from './referralRepository.service.js'
import { createReferralCache } from './referralCache.service.js'
// Dependency contract: withTransaction(fn) invokes fn({execute, ...trusted DB
// context}) in one transaction; it must roll back on error. Auth adapter supplies
// canonical verified userId; checkBindingEligibility locks/validates canonical
// identity, policy and risk state inside that transaction before binding.
// Binding still needs a real transaction adapter. Transfer instead uses a
// single privileged SQL RPC, so it never simulates a transaction with REST.
// Defaults remain disabled; the server composition root must inject the adapter.
export function createReferralAtomicTransfer(supabase) {
  if (!supabase || typeof supabase.rpc !== 'function') throw new ReferralError('REFERRAL_NOT_READY',503)
  return async function atomicTransfer({userId,diamonds,requestKey:key}={}) {
    const u=requireUuid(userId), amount=transferAmount(diamonds), id=requestKey(key)
    if (BigInt(amount)>=100000000000000n) throw new ReferralError('REFERRAL_INVALID_DIAMONDS')
    const {data,error}=await supabase.rpc('shadow_referral_transfer_server_v1',{
      p_user:u,p_request_key:id,p_diamonds:amount,
    })
    if (error) {
      const mapped = {
        REFERRAL_DISABLED:503, REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE:409,
        REFERRAL_WALLET_NOT_FOUND:409, REFERRAL_RECOVERY_PENDING:409,
        REFERRAL_TRANSFER_REPLAY_MISMATCH:409, REFERRAL_TRANSFER_INVALID:400,
      }
      if (Object.hasOwn(mapped,error.message)) throw new ReferralError(error.message,mapped[error.message])
      throw new ReferralError('REFERRAL_OPERATION_FAILED',503)
    }
    if (!data || data.ok!==true || data.requestKey!==id || typeof data.replayed!=='boolean'
      || typeof data.diamonds!=='string' || transferAmount(data.diamonds)!==amount
      || typeof data.available_diamonds!=='string' || !/^\d+(?:\.\d{1,8})?$/.test(data.available_diamonds)) {
      throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
    }
    return data
  }
}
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
      // The SQL RPC checks policy under lock and commits both wallet writes atomically.
      return atomicTransfer({userId:u,diamonds:amount,requestKey:id})
    },
  })
}

import { rateLimit } from 'express-rate-limit'
import { bodyFields, queryFields, referralHandler as handle, requireMethods } from './referralHttp.js'
import { ReferralError, requireUuid } from '../services/referralPolicy.service.js'

// Detail adapter must independently authorize the current admin, read only the
// requested referral withdrawal, and return an allowlisted private bank snapshot.
// Never expose bank details through list/search/cache. Proof and passkey checks
// are performed by Batch 05 verifyAdminAction in the trusted transaction adapter.
export function registerReferralAdminRoutes(router,{withdrawal,security,adminDetail}) {
  requireMethods(withdrawal,['adminList','adminResolve'])
  const read=security.adminRead,write=security.adminWrite
  // Pre-auth IP protection; keep the injected account/permission/CSRF chain intact.
  // Share separate read/write budgets across this router, independent of route IDs.
  const ipOptions={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'REFERRAL_RATE_LIMITED'}}
  const readIpLimit=rateLimit({...ipOptions,limit:120})
  const writeIpLimit=rateLimit({...ipOptions,limit:30})
  router.get('/withdrawals',readIpLimit,...read,handle(req=>{const q=queryFields(req,['page','status']);return withdrawal.adminList(req,q.page??1,q.status??'open')}))
  router.get('/withdrawals/:id',readIpLimit,...read,handle(req=>{
    queryFields(req)
    if(typeof adminDetail!=='function') throw new ReferralError('REFERRAL_NOT_READY',503)
    return adminDetail(req,requireUuid(req.params.id))
  }))
  router.post('/withdrawals/:id/resolve',writeIpLimit,...write,handle(req=>{
    queryFields(req)
    const b=bodyFields(req,['userId','target','reference','note','passkey_pin','transfer_confirmed','proof_id'],['userId','target','passkey_pin'])
    if(typeof b.passkey_pin!=='string'||!/^\d{6}$/.test(b.passkey_pin)) throw new ReferralError('REFERRAL_ADMIN_VERIFICATION_REQUIRED',403)
    if(b.target==='completed'&&(b.transfer_confirmed!==true||typeof b.proof_id!=='string')) throw new ReferralError('REFERRAL_PAYMENT_PROOF_REQUIRED')
    if(b.proof_id!==undefined) requireUuid(b.proof_id)
    // The service gets the verified request context for PIN and proof validation.
    // Client userId is only a candidate: verifyAdminAction must match request owner.
    return withdrawal.adminResolve(req,{id:requireUuid(req.params.id),userId:requireUuid(b.userId),target:b.target,reference:b.reference??null,note:b.note??null})
  }))
  return router
}

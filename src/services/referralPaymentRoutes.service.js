import {bodyFields,queryFields,referralHandler as handle} from '../routes/referralHttp.js'
import {createReferralSecurity} from '../routes/referralSecurity.middleware.js'
// Register only on the already authenticated reader router. No new auth engine.
export function registerReferralPaymentRoutes(router,{profile,middleware}){
  const s=createReferralSecurity(middleware)
  router.get('/payment/terms',...s.readerRead,handle(req=>{queryFields(req);return profile.terms(req)}))
  router.post('/payment/profile',...s.readerWrite,handle(req=>{queryFields(req);const b=bodyFields(req,['uploadId'],['uploadId']);return profile.save(req,b)}))
  return router
}

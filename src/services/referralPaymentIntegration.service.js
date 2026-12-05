import {createReferralPaymentProfileService} from './referralPaymentProfile.service.js'
import {createVerifiedReferralWithdrawalService} from './referralVerifiedWithdrawal.service.js'
import {registerReferralPaymentRoutes} from './referralPaymentRoutes.service.js'
// Replace the Batch 05 withdrawal service instance at the existing composition root.
// Never mount both the old and new withdrawal mutation services.
// All adapters use the existing trusted auth/storage/payment infrastructure.
const required=['authenticate','authorizeAdmin','withTransaction','loadCanonicalRate','checkWithdrawalRisk','verifyPrivateQr','verifyOwnerPin','verifyBankPayment','claimPayment','verifyNoPayment','signPrivateQr']
export function createReferralPaymentIntegration(options={}){
  const ready=options.ready===true
  if(ready&&required.some(k=>typeof options[k]!=='function'))throw new TypeError('Referral payment integration adapters incomplete')
  const profile=createReferralPaymentProfileService({...options,ready})
  const withdrawal=createVerifiedReferralWithdrawalService({...options,ready})
  return Object.freeze({ready,profile,withdrawal,adminDetail:(ctx,id)=>withdrawal.adminDetail(ctx,id),registerReaderRoutes(router,middleware){if(ready)registerReferralPaymentRoutes(router,{profile,middleware});return router}})
}

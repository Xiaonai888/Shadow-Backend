import express from 'express'
import {rateLimit} from 'express-rate-limit'
import {requireAdmin} from '../middleware/auth.middleware.js'
import {supabase} from '../config/supabase.js'
import {createReceiptApprovalReadiness} from '../services/payment-receipt/receiptApprovalReadiness.service.js'
import {createReceiptProviderCheck,receiptProviderProductionConfigured} from '../services/payment-receipt/receiptProviderCheck.service.js'
import {verifyAuthorPreOrderPayWaySettlement} from '../services/authorPreOrderPayWayVerification.service.js'
// Existing GET is preserved. Explicit POST performs a read-only provider check.
const router=express.Router()
const inspect=createReceiptApprovalReadiness({db:supabase,expectedOutlet:process.env.RECEIPT_ABA_EXPECTED_OUTLET})
const providerCheck=createReceiptProviderCheck({db:supabase,verifySettlement:verifyAuthorPreOrderPayWaySettlement,isProduction:()=>receiptProviderProductionConfigured(process.env.ABA_PAYWAY_MODE,process.env.ABA_PAYWAY_CHECK_TRANSACTION_URL)})
const opts={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'RECEIPT_RATE_LIMITED'}}
const edge=rateLimit({...opts,limit:30})
const admin=rateLimit({...opts,limit:15,keyGenerator:req=>String(req.admin?.admin_id||req.admin?.id||req.admin?.sub||'unknown')})
const providerLimit=rateLimit({...opts,limit:4,keyGenerator:req=>String(req.admin?.admin_id||req.admin?.id||req.admin?.sub||'unknown')})
function guard(req,res,next){
 res.set('Cache-Control','private, no-store');res.set('Vary','Authorization')
 if(process.env.PAYMENT_RECEIPT_ENABLED!=='true')return res.status(404).json({ok:false,code:'RECEIPT_DISABLED'})
 if(req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0)return res.status(415).json({ok:false,code:'RECEIPT_BODY_NOT_ALLOWED'})
 return next()
}
router.get('/admin/:submissionId',edge,guard,requireAdmin,admin,async(req,res)=>{
 try{return res.json({ok:true,...await inspect(req.params.submissionId)})}
 catch(e){const known=/^RECEIPT_[A-Z0-9_]+$/.test(e?.code??'')&&Number.isInteger(e?.statusCode)&&e.statusCode>=400&&e.statusCode<600
  if(!known)console.error('RECEIPT_APPROVAL_READINESS_FAILED',String(e?.name??'Error'))
  return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'RECEIPT_APPROVAL_CHECK_UNAVAILABLE'})}
})
router.post('/admin/:submissionId/provider-check',edge,guard,requireAdmin,admin,providerLimit,async(req,res)=>{
 try{return res.json({ok:true,...await providerCheck(req.params.submissionId)})}
 catch(e){const known=/^RECEIPT_[A-Z0-9_]+$/.test(e?.code??'')&&Number.isInteger(e?.statusCode)&&e.statusCode>=400&&e.statusCode<600
  if(!known)console.error('RECEIPT_PROVIDER_CHECK_FAILED',String(e?.name??'Error'))
  return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'RECEIPT_PROVIDER_CHECK_UNAVAILABLE'})}
})
export default router

import express from 'express'
import {rateLimit} from 'express-rate-limit'
import {requireUser} from '../middleware/user.middleware.js'
import {supabase} from '../config/supabase.js'
import {createReceiptOrderBinding} from '../services/payment-receipt/receiptOrderBinding.service.js'
// Mount at /api/payment-receipt-order-binding during integration, before the global body parser.
// POST /:submissionId/orders/:orderId has no body; the actor comes only from requireUser.
const router=express.Router()
const service=createReceiptOrderBinding({db:supabase})
const options={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'RECEIPT_RATE_LIMITED'}}
const edge=rateLimit({...options,limit:30})
const actor=rateLimit({...options,limit:8,keyGenerator:req=>String(req.user.user_id)})
function guard(req,res,next){
  res.set('Cache-Control','private, no-store')
  res.set('Vary','Authorization')
  if(process.env.PAYMENT_RECEIPT_ENABLED!=='true') return res.status(404).json({ok:false,code:'RECEIPT_DISABLED'})
  if(req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0) return res.status(415).json({ok:false,code:'RECEIPT_BODY_NOT_ALLOWED'})
  return next()
}
router.post('/:submissionId/orders/:orderId',edge,guard,requireUser,actor,async(req,res)=>{
  try{return res.json({ok:true,...await service.bind(req.user.user_id,req.params.submissionId,req.params.orderId)})}
  catch(e){
    const known=/^RECEIPT_[A-Z0-9_]+$/.test(e?.code??'')&&Number.isInteger(e?.statusCode)&&e.statusCode>=400&&e.statusCode<600
    if(!known)console.error('RECEIPT_ORDER_BINDING_FAILED',String(e?.name??'Error'))
    return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'RECEIPT_BINDING_UNAVAILABLE'})
  }
})
router.get('/:submissionId/orders',edge,guard,requireUser,actor,async(req,res)=>{
  try{return res.json({ok:true,...await service.list(req.user.user_id,req.params.submissionId,Number(req.query.page??1))})}
  catch(e){
    const known=/^RECEIPT_[A-Z0-9_]+$/.test(e?.code??'')&&Number.isInteger(e?.statusCode)&&e.statusCode>=400&&e.statusCode<600
    if(!known)console.error('RECEIPT_ORDER_CANDIDATES_FAILED',String(e?.name??'Error'))
    return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'RECEIPT_BINDING_UNAVAILABLE'})
  }
})
export default router

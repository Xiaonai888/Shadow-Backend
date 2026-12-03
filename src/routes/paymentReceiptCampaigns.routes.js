import express from 'express'
import {rateLimit} from 'express-rate-limit'
import {requireUser} from '../middleware/user.middleware.js'
import {supabase} from '../config/supabase.js'
import {createReceiptAccess} from '../services/payment-receipt/receiptAccess.service.js'
import {createReceiptCampaigns} from '../services/payment-receipt/receiptCampaigns.service.js'
// Mount at /api/payment-receipt-campaigns before any generic catch-all.
const router=express.Router()
const limits={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'RECEIPT_RATE_LIMITED'}}
const edge=rateLimit({...limits,limit:60})
const actor=rateLimit({...limits,limit:20,keyGenerator:req=>String(req.user.user_id)})
const list=createReceiptCampaigns({db:supabase,access:createReceiptAccess({db:supabase})})
router.get('/:conversationId',edge,requireUser,actor,async(req,res)=>{
  res.set('Cache-Control','private, no-store');res.set('Vary','Authorization')
  if(process.env.PAYMENT_RECEIPT_ENABLED!=='true')return res.status(404).json({ok:false,code:'RECEIPT_DISABLED'})
  try{
    const raw=req.query.offset??'0'
    if(typeof raw!=='string'||!/^\d{1,4}$/.test(raw))return res.status(400).json({ok:false,code:'RECEIPT_INVALID_ID'})
    return res.json({ok:true,...await list({readerId:req.user.user_id,conversationId:req.params.conversationId,offset:Number(raw)})})
  }catch(e){const known=/^RECEIPT_[A-Z0-9_]+$/.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<=599;return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'RECEIPT_UNAVAILABLE'})}
})
export default router

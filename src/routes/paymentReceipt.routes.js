import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { supabase } from '../config/supabase.js'
import { createReceiptAccess } from '../services/payment-receipt/receiptAccess.service.js'
import { createReceiptR2 } from '../services/payment-receipt/receiptR2.service.js'
import { createReceiptApi } from '../services/payment-receipt/receiptApi.service.js'
import { createReceiptChatNotice } from '../services/payment-receipt/receiptChatNotice.service.js'
import { sendChatPush } from '../services/chatPush.service.js'

// Mount later at /api/payment-receipts. No multer, multipart, buffer or image route.
const router=express.Router()
const limits={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'RECEIPT_RATE_LIMITED'}}
const edge=rateLimit({...limits,limit:30})
const actor=rateLimit({...limits,limit:8,keyGenerator:req=>String(req.user.user_id)})
let api
function getApi(){return api??=createReceiptApi({db:supabase,access:createReceiptAccess({db:supabase}),r2:createReceiptR2(),notifySubmitted:createReceiptChatNotice({db:supabase,sendPush:sendChatPush})})}
router.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  if(process.env.PAYMENT_RECEIPT_ENABLED!=='true')return res.status(404).json({ok:false,code:'RECEIPT_DISABLED'})
  if(!req.is('application/json'))return res.status(415).json({ok:false,code:'RECEIPT_JSON_ONLY'})
  if(req.headers['content-encoding'] && req.headers['content-encoding']!=='identity')return res.status(415).json({ok:false,code:'RECEIPT_JSON_ONLY'})
  if(Number(req.headers['content-length']||0)>16384)return res.status(413).json({ok:false,code:'RECEIPT_JSON_TOO_LARGE'})
  next()
})
router.use(edge,requireUser,actor,express.json({limit:'16kb',strict:true,inflate:false}))
const handle=method=>async(req,res)=>{
  try{
    if(Buffer.byteLength(JSON.stringify(req.body??null))>16384)return res.status(413).json({ok:false,code:'RECEIPT_JSON_TOO_LARGE'})
    const result=await getApi()[method](req.user.user_id,req.body)
    return res.json({ok:true,...result})
  }catch(e){
    const known=/^RECEIPT_[A-Z0-9_]+$/.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<=599
    if(!known)console.error('PAYMENT_RECEIPT_API_FAILED',String(e?.name||'Error'))
    return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'RECEIPT_UNAVAILABLE'})
  }
}
router.post('/begin',handle('begin'))
router.post('/finish',handle('finish'))
router.use((e,req,res,next)=>{if(res.headersSent)return next(e);return res.status(e?.status===413?413:400).json({ok:false,code:e?.status===413?'RECEIPT_JSON_TOO_LARGE':'RECEIPT_INVALID_JSON'})})
export default router

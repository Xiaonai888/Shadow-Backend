import { supabase } from '../config/supabase.js'
import { verifyAdminPasskeyPin } from '../services/adminPasskeyPin.service.js'
import { initPayoutReceiptDirect, promotePayoutReceiptDirect, isDirectPayoutReceiptPath, verifySavedPayoutReceipt, deleteUncommittedPayoutReceipt, cleanupPayoutReceiptTemp } from '../services/adminStoryPayoutReceiptDirect.service.js'

const BUCKET = 'author-payout-receipts'
const MAX_RECEIPT_SIZE = 2 * 1024 * 1024
const IMAGE_TYPES = { 'image/png': { format: 'png', extension: 'png' }, 'image/jpeg': { format: 'jpeg', extension: 'jpg' }, 'image/webp': { format: 'webp', extension: 'webp' } }
const ID_PATTERN = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
function ownerOnly(req,res) {
  if (String(req.admin?.role||'').toLowerCase()==='owner') return true
  res.status(403).json({ok:false,message:'Owner access required for story payouts'});return false
}
function payoutIdFrom(req,res) {
  const id=String(req.params.id||'').trim()
  if(ID_PATTERN.test(id)) return id
  res.status(400).json({ok:false,message:'Invalid payout ID'});return null
}
async function loadPayout(id) {
  const {data,error}=await supabase.from('author_payouts').select('id,status,net_payout_usd,payment_method_id,transfer_recorded_at,receipt_path').eq('id',id).maybeSingle()
  if(error) throw error
  return data
}
async function checkOwnerPasskey(req,res,id) {
  const pin=String(req.body?.passkey_pin||'').trim()
  if(!/^\d{6}$/.test(pin)){res.status(400).json({ok:false,message:'A 6-digit owner Passkey is required'});return false}
  const verified=await verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:`author_payout:${id}`})
  if(!verified.ok){res.status(verified.status||403).json(verified);return false}
  return true
}
export async function recordAdminStoryPayoutTransfer(req,res) {
  if(!ownerOnly(req,res)) return
  const id=payoutIdFrom(req,res);if(!id)return
  if(req.body?.transfer_confirmed!==true)return res.status(400).json({ok:false,message:'Confirm the bank transfer was actually completed before recording it'})
  const reference=String(req.body?.transfer_reference||'').trim()
  if(reference.length<4||reference.length>120)return res.status(400).json({ok:false,message:'Enter the bank transaction reference (4–120 characters)'})
  try {
    const payout=await loadPayout(id)
    if(!payout)return res.status(404).json({ok:false,message:'Payout not found'})
    if(payout.status==='awaiting_receipt'||payout.transfer_recorded_at)return res.status(409).json({ok:false,code:'TRANSFER_ALREADY_RECORDED',message:'Transfer already recorded. Do not transfer again; upload the receipt instead.'})
    if(payout.status!=='scheduled'||!payout.payment_method_id||Number(payout.net_payout_usd)<10)return res.status(409).json({ok:false,message:'This payout is not eligible for transfer recording'})
    if(!await checkOwnerPasskey(req,res,id))return
    const {data,error}=await supabase.rpc('record_author_story_payout_transfer',{p_payout_id:id,p_reference:reference})
    if(error)throw error
    if(data?.already_recorded)return res.status(409).json({ok:false,code:'TRANSFER_ALREADY_RECORDED',message:'Transfer already recorded. Do not transfer again; upload the receipt instead.'})
    res.set('Cache-Control','no-store');return res.status(200).json({ok:true,result:data})
  }catch(error){console.error('RECORD STORY PAYOUT TRANSFER ERROR:',error);return res.status(500).json({ok:false,message:'Could not record transfer. Check the payout status before taking any further action; do not transfer again.'})}
}
function receiptContext(req,res) {
  res.set('Cache-Control','private, no-store')
  if(!ownerOnly(req,res))return null
  const payoutId=payoutIdFrom(req,res);if(!payoutId)return null
  if(!req.is('application/json')){res.status(415).json({ok:false,message:'JSON direct upload required'});return null}
  return {payoutId,adminId:String(req.admin?.admin_id||'')}
}
async function eligibleReceipt(id,res) {
  const payout=await loadPayout(id)
  if(!payout){res.status(404).json({ok:false,message:'Payout not found'});return null}
  if(payout.status!=='awaiting_receipt'||!payout.transfer_recorded_at){res.status(409).json({ok:false,message:'Record the completed transfer first. Do not transfer again if it was already sent.'});return null}
  return payout
}
function receiptFailure(res,error){
  if(error?.statusCode>=400&&error.statusCode<500)return res.status(error.statusCode).json({ok:false,message:error.message})
  console.error('DIRECT STORY PAYOUT RECEIPT ERROR:',error?.code||error?.name||'UNKNOWN')
  return res.status(error?.statusCode===503?503:500).json({ok:false,message:'Could not save receipt. Do not transfer money again.'})
}
export async function initAdminStoryPayoutReceipt(req,res){
  const ctx=receiptContext(req,res);if(!ctx)return
  try{
    const payout=await eligibleReceipt(ctx.payoutId,res);if(!payout)return
    if(payout.receipt_path)return res.status(200).json({ok:true,receipt_path:payout.receipt_path,already_saved:true})
    return res.status(201).json({ok:true,...initPayoutReceiptDirect({...ctx,mimeType:req.body?.mime_type,fileSize:req.body?.file_size})})
  }catch(error){return receiptFailure(res,error)}
}
export async function finalizeAdminStoryPayoutReceipt(req,res){
  const ctx=receiptContext(req,res);if(!ctx)return
  const args={...ctx,uploadToken:req.body?.upload_token}
  let path=null
  try{
    const payout=await eligibleReceipt(ctx.payoutId,res);if(!payout)return
    if(payout.receipt_path)return res.status(200).json({ok:true,receipt_path:payout.receipt_path,already_saved:true})
    path=await promotePayoutReceiptDirect(args)
    const {data:saved,error}=await supabase.from('author_payouts').update({receipt_path:path,updated_at:new Date().toISOString()}).eq('id',ctx.payoutId).eq('status','awaiting_receipt').not('transfer_recorded_at','is',null).is('receipt_path',null).select('id,receipt_path').maybeSingle()
    // An uncertain database result must not cause deletion of a possibly committed receipt.
    if(error)throw error
    if(!saved){
      const current=await loadPayout(ctx.payoutId)
      if(current?.receipt_path!==path) await deleteUncommittedPayoutReceipt(ctx.payoutId,path).catch(()=>{})
      if(current?.status==='awaiting_receipt'&&current.receipt_path){
        void cleanupPayoutReceiptTemp(args).catch(()=>{})
        return res.status(200).json({ok:true,receipt_path:current.receipt_path,already_saved:true})
      }
      return res.status(409).json({ok:false,message:'Payout status changed. Check its status; do not transfer again.'})
    }
    void cleanupPayoutReceiptTemp(args).catch(()=>{})
    return res.status(201).json({ok:true,receipt_path:saved.receipt_path})
  }catch(error){return receiptFailure(res,error)}
}
export function uploadAdminStoryPayoutReceipt(req,res){
  if(!ownerOnly(req,res))return
  res.set('Cache-Control','no-store')
  return res.status(410).json({ok:false,code:'LEGACY_MEDIA_UPLOAD_DISABLED',message:'Refresh the Admin Dashboard to upload directly to Cloudflare. Do not transfer again.'})
}
export async function markAdminStoryPayoutPaid(req,res){
  if(!ownerOnly(req,res))return
  const id=payoutIdFrom(req,res);if(!id)return
  const receiptPath=String(req.body?.receipt_path||'').trim()
  if(!new RegExp(`^payouts/${id}/[a-zA-Z0-9._-]{1,120}$`,'i').test(receiptPath))return res.status(400).json({ok:false,message:'Upload a receipt for this payout first'})
  try{
    const payout=await loadPayout(id)
    if(!payout)return res.status(404).json({ok:false,message:'Payout not found'})
    if(payout.status==='paid')return res.status(409).json({ok:false,code:'ALREADY_PAID',message:'Payout was already recorded as paid. Do not transfer again.'})
    if(payout.status!=='awaiting_receipt'||!payout.transfer_recorded_at||!payout.payment_method_id||Number(payout.net_payout_usd)<10)return res.status(409).json({ok:false,message:'Transfer must be recorded before receipt confirmation'})
    if(!payout.receipt_path||payout.receipt_path!==receiptPath)return res.status(409).json({ok:false,message:'The receipt must be saved on this payout before confirming paid'})
    if(isDirectPayoutReceiptPath(id,receiptPath)){
      try{await verifySavedPayoutReceipt(id,receiptPath)}catch(error){return res.status(error?.statusCode>=400&&error.statusCode<500?400:503).json({ok:false,message:'Unable to verify saved private receipt. Check payout status; do not transfer again.'})}
    }else{
      // Read-only compatibility for receipts saved before R2 migration.
      const {data:receipt,error:receiptError}=await supabase.storage.from(BUCKET).download(receiptPath)
      if(receiptError||!receipt||!Object.hasOwn(IMAGE_TYPES,receipt.type)||receipt.size<100||receipt.size>MAX_RECEIPT_SIZE)return res.status(400).json({ok:false,message:'Upload a valid saved PNG, JPG, or WEBP receipt (max 2 MB)'})
    }
    if(!await checkOwnerPasskey(req,res,id))return
    const adminNote=String(req.body?.admin_note||'').trim().slice(0,500)
    const {data,error}=await supabase.rpc('mark_author_payout_paid',{p_payout_id:id,p_admin_note:JSON.stringify({receipt_path:receiptPath,admin_note:adminNote})})
    if(error)throw error
    res.set('Cache-Control','no-store');return res.status(200).json({ok:true,result:data})
  }catch(error){console.error('CONFIRM STORY PAYOUT PAID ERROR:',error);return res.status(500).json({ok:false,message:'Could not confirm payout. Check its status before retrying; do not transfer again.'})}
}

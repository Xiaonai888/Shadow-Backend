// New endpoints; do not mount without requireAdmin + requireStoryPayoutPageV2.
// Reuse existing direct init/finalize endpoints under the same middleware.
import { resolveRecordedWithdrawalReference } from './adminWithdrawalPaymentDetails.controller.js'
import { supabase } from '../config/supabase.js'
import { settleVerifiedStoryPayoutV2 } from '../services/storyPayoutSettlementV2.service.js'
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
function context(req,res) {
  res.set('Cache-Control','private, no-store')
  const id=String(req.params.id||'').toLowerCase()
  if(!req.storyPayoutPageAccess?.owner || String(req.admin?.role).toLowerCase()!=='owner') throw fail(403,'Unlock the payout page')
  if(!UUID.test(id)) throw fail(400,'Invalid payout ID')
  return {id,adminId:req.storyPayoutPageAccess.owner}
}
async function load(id) {
  const {data,error}=await supabase.from('author_payouts').select('id,status,net_payout_usd,payout_month,payment_method_id,transfer_recorded_at,transfer_reference,receipt_path,paid_at').eq('id',id).maybeSingle()
  if(error) throw error
  if(!data) throw fail(404,'Payout not found')
  return data
}
function reference(req) {
  const ref=String(req.body?.transfer_reference||'').trim()
  if(req.body?.transfer_confirmed!==true || ref.length<4 || ref.length>120) throw fail(400,'Confirm the completed bank transfer and enter its reference')
  return ref
}
function errorResponse(res,e) {
  if(!e.statusCode) console.error('STORY_PAYOUT_V2',e.code||e.name||'UNKNOWN')
  return res.status(e.statusCode||503).json({ok:false,message:e.statusCode?e.message:'Check the payout status before retrying. Do not transfer money again.'})
}
// The UI calls this after the owner confirms the external bank transfer, before upload.
// Awaiting receipt remains an internal recovery state if upload fails.
export async function recordStoryPayoutTransferV2(req,res) {
  try {
    const {id}=context(req,res)
    if(req.body?.transfer_confirmed!==true) throw fail(400,'Confirm the completed bank transfer first')
    const ref=await resolveRecordedWithdrawalReference('story',id,req.body?.transfer_reference)
    const p=await load(id)
    if(p.status==='paid') throw fail(409,'Already paid. Do not transfer again.')
    if(p.status==='awaiting_receipt') {
      if(p.transfer_reference!==ref || !p.transfer_recorded_at) throw fail(409,'Recorded transfer differs. Do not transfer again.')
      return res.json({ok:true,already_recorded:true,status:p.status,receipt_path:p.receipt_path,transfer_reference:p.transfer_reference})
    }
    if(p.status!=='scheduled'||!p.payment_method_id||Number(p.net_payout_usd)<10) throw fail(409,'Payout is not ready')
    const {data,error}=await supabase.rpc('record_author_story_payout_transfer',{p_payout_id:id,p_reference:ref})
    if(error) throw error
    const current=await load(id)
    if(current.status!=='awaiting_receipt'||!current.transfer_recorded_at||current.transfer_reference!==ref) throw fail(409,'Transfer state changed. Do not transfer again.')
    return res.json({ok:true,status:current.status,already_recorded:Boolean(data?.already_recorded),receipt_path:current.receipt_path,transfer_reference:current.transfer_reference})
  } catch(e){return errorResponse(res,e)}
}
export async function confirmStoryPayoutV2(req,res) {
  try {
    const {id,adminId}=context(req,res), ref=reference(req)
    const path=String(req.body?.receipt_path||'').trim(), note=String(req.body?.admin_note||'').trim()
    const p=await load(id)
    if(!['awaiting_receipt','paid'].includes(p.status)||!p.transfer_recorded_at||p.transfer_reference!==ref||!p.receipt_path||p.receipt_path!==path) throw fail(409,'Recorded transfer and saved receipt must match. Do not transfer again.')
    const result=await settleVerifiedStoryPayoutV2({payoutId:id,receiptPath:path,transferReference:ref,adminId,note,transferConfirmed:true})
    return res.json({ok:true,result})
  } catch(e){return errorResponse(res,e)}
}

// New endpoints; mount behind requireUser (author) or requireAdmin + payout page grant (owner).
import { supabase } from '../config/supabase.js'
import { getPrivatePayoutReceiptReadUrl } from '../services/storyPayoutReceiptReadV2.service.js'
import { isDirectPayoutReceiptPath } from '../services/adminStoryPayoutReceiptDirect.service.js'
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const fields='id,author_id,user_id,payout_month,net_payout_usd,status,paid_at,transfer_recorded_at,transfer_reference,payment_method_snapshot,receipt_path,admin_note'
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
function errorResponse(res,e){if(!e.statusCode) console.error('PAYOUT_HISTORY_V2',e.code||e.name||'UNKNOWN');return res.status(e.statusCode||503).json({ok:false,message:e.statusCode?e.message:'Unable to load payout history'})}
async function author(req){
  const user=String(req.user?.user_id||'')
  if(!UUID.test(user))throw fail(401,'Sign in required')
  const {data,error}=await supabase.from('author_pages').select('id,user_id').eq('user_id',user).maybeSingle()
  if(error)throw error
  if(!data)throw fail(403,'Author page required')
  return data
}
function publicDetail(p){
  const m=p.payment_method_snapshot||{}
  let note=''
  try{const n=JSON.parse(p.admin_note||'{}');if(typeof n?.admin_note==='string')note=n.admin_note.slice(0,500)}catch{ /* Do not expose unstructured legacy internal notes. */ }
  return {id:p.id,payout_month:p.payout_month,amount_usd:Number(p.net_payout_usd),status:p.status,paid_at:p.paid_at,transfer_recorded_at:p.transfer_recorded_at,transfer_reference:p.transfer_reference,bank_name:m.bank_name||m.display_name||null,account_name:m.account_name||null,method_type:m.method_type||null,has_receipt:Boolean(p.receipt_path),note}
}
async function receipt(p){
  if(!p.receipt_path)return {receipt_url:null}
  if(isDirectPayoutReceiptPath(p.id,p.receipt_path))return getPrivatePayoutReceiptReadUrl(p.id,p.receipt_path)
  // Legacy receipt read only; restrict path to this paid payout, never upload via Supabase.
  if(!new RegExp(`^payouts/${p.id}/[a-zA-Z0-9._-]{1,120}$`).test(p.receipt_path))throw fail(409,'Legacy receipt path invalid')
  const {data,error}=await supabase.storage.from('author-payout-receipts').createSignedUrl(p.receipt_path,120)
  if(error||!data?.signedUrl)throw fail(503,'Receipt temporarily unavailable')
  return {receipt_url:data.signedUrl,expires_in_seconds:120}
}
export async function getMyStoryPayoutHistoryV2(req,res){
  res.set('Cache-Control','private, no-store')
  try{
    const a=await author(req), page=Number(req.query.page||1)
    if(!Number.isSafeInteger(page)||page<1||page>100000)throw fail(400,'Invalid page')
    const {data,count,error}=await supabase.from('author_payouts').select('id,payout_month,net_payout_usd,status,paid_at,receipt_path',{count:'exact'}).eq('author_id',a.id).eq('user_id',a.user_id).eq('status','paid').order('payout_month',{ascending:false}).order('id',{ascending:false}).range((page-1)*20,page*20-1)
    if(error)throw error
    return res.json({ok:true,payouts:(data||[]).map(p=>({id:p.id,payout_month:p.payout_month,amount_usd:Number(p.net_payout_usd),status:p.status,paid_at:p.paid_at,has_receipt:Boolean(p.receipt_path)})),pagination:{page,limit:20,total:count||0,has_next:page*20<(count||0)}})
  }catch(e){return errorResponse(res,e)}
}
async function detail(req,res,owner){
  res.set('Cache-Control','private, no-store')
  try{
    const id=String(req.params.id||'').toLowerCase()
    if(!UUID.test(id))throw fail(400,'Invalid payout ID')
    let q=supabase.from('author_payouts').select(fields).eq('id',id).eq('status','paid')
    if(owner){if(!req.storyPayoutPageAccess?.owner||String(req.admin?.role).toLowerCase()!=='owner')throw fail(403,'Unlock payout page')}
    else{const a=await author(req);q=q.eq('author_id',a.id).eq('user_id',a.user_id)}
    const {data,error}=await q.maybeSingle()
    if(error)throw error
    if(!data)throw fail(404,'Paid payout not found')
    return res.json({ok:true,payout:publicDetail(data),...await receipt(data)})
  }catch(e){return errorResponse(res,e)}
}
export const getMyStoryPayoutDetailV2=(req,res)=>detail(req,res,false)
export const getAdminStoryPayoutDetailV2=(req,res)=>detail(req,res,true)

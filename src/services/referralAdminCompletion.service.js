// Mounted only in the existing owner-authenticated referral router.
import {ReferralError,requireUuid} from './referralPolicy.service.js'
import {resolveReferralAdminSearch} from './referralAdminSearch.service.js'
import {buildReferralIncomeExport,referralIncomeExportSql,REFERRAL_EXPORT_MAX_ROWS} from './referralAdminExport.service.js'
import {queryFields,sendReferralError} from '../routes/referralHttp.js'
import {reportMonth} from './referralAdminReportRepository.service.js'
export async function resolveMountedReferralSearch(db,value){
 return resolveReferralAdminSearch(value,{resolveUsername:async({username})=>{
  const {data,error}=await db.rpc('shadow_referral_admin_username_server_v1',{p_username:username})
  if(error){if(error.message==='REFERRAL_ADMIN_SEARCH_AMBIGUOUS')throw new ReferralError(error.message,409);throw new ReferralError('REFERRAL_OPERATION_FAILED',503)}
  return data===null?null:{exact:true,userId:requireUuid(data)}
 }})
}
export function createReferralIncomeDownload({db,makeExcel=async(headings,rows,sheet)=>{
 const {excelFile}=await import('../controllers/adminStoryPayoutExcel.controller.js');return excelFile(headings,rows,sheet)
},now=Date.now}={}){
 let busy=false,lastStart=null
 return async(req,res)=>{
  res.set('Cache-Control','private, no-store')
  if(String(req.admin?.role||'').toLowerCase()!=='owner')return sendReferralError(res,new ReferralError('REFERRAL_FORBIDDEN',403))
  let month
  try{const q=queryFields(req,['month']);month=reportMonth(q.month)}catch(e){return sendReferralError(res,e)}
  // One in-flight export per process; explicit repeated clicks are throttled.
  const t=now();if(busy||lastStart!==null&&t-lastStart<10000)return sendReferralError(res,new ReferralError('REFERRAL_EXPORT_BUSY',429))
  busy=true;lastStart=t
  try{
   const report=await buildReferralIncomeExport({month,query:async(sql,params)=>{
    // The legacy helper receives only this fixed RPC adapter, not a generic SQL endpoint.
    if(sql!==referralIncomeExportSql||params[0]!==month+'-01'||params[1]!==REFERRAL_EXPORT_MAX_ROWS+1)throw new ReferralError('REFERRAL_EXPORT_NOT_READY',503)
    const {data,error}=await db.rpc('shadow_referral_admin_export_server_v1',{p_month:month})
    if(error){if(error.message==='REFERRAL_EXPORT_LIMIT_EXCEEDED')throw new ReferralError(error.message,413);throw new ReferralError('REFERRAL_OPERATION_FAILED',503)}
    return data
   }})
   const file=await makeExcel(['Commission ID','Author ID','Reader ID','Unlock date UTC','Actual paid diamonds (exact text)','Commission diamonds (exact text)','Reversed diamonds (exact text)','Net diamonds (exact text)'],report.rows.map(r=>[r.id,r.author_id,r.reader_id,r.unlocked_at,r.actual_paid_diamonds,r.commission_diamonds,r.reversed_diamonds,r.net_commission_diamonds]),'Referral Income')
   if(!Buffer.isBuffer(file)||file.length<4||file.readUInt32LE(0)!==0x04034b50)throw new ReferralError('REFERRAL_EXPORT_NOT_READY',503)
   if(res.destroyed||res.writableEnded)return
   res.set('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   res.set('Content-Disposition',`attachment; filename="${report.filename}"`)
   return res.status(200).send(file)
  }catch(e){return sendReferralError(res,e)}finally{busy=false}
 }
}

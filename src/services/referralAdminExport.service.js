import { ReferralError, requireUuid } from './referralPolicy.service.js'
import { reportMonth } from './referralAdminReportRepository.service.js'
// One parameterized read, same month/cohort semantics as SQL 21. The injected
// query adapter MUST use a trusted read-only transaction and statement timeout.
// No table names or SQL fragments come from HTTP. No new XLSX library.
export const REFERRAL_EXPORT_MAX_ROWS=10000
export const referralIncomeExportSql=`WITH cohort AS (
 SELECT c.id,c.author_id,c.reader_id,c.unlocked_at,c.actual_paid_diamonds,c.commission_diamonds,
 coalesce((SELECT sum(r.reversed_diamonds) FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id),0) AS reversed_diamonds
 FROM public.shadow_referral_commissions_v1 c
 WHERE c.unlocked_at>=($1::date::timestamp AT TIME ZONE 'Asia/Phnom_Penh')
 AND c.unlocked_at<(($1::date+interval '1 month') AT TIME ZONE 'Asia/Phnom_Penh')
 ) SELECT id,author_id,reader_id,unlocked_at,actual_paid_diamonds::text,commission_diamonds::text,reversed_diamonds::text,
 (commission_diamonds-reversed_diamonds)::text AS net_commission_diamonds
 FROM cohort ORDER BY unlocked_at DESC,id DESC LIMIT $2::integer`
function units(value){if(typeof value!=='string'||! /^\d{1,32}(?:\.\d{1,8})?$/.test(value))throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503);const [a,b='']=value.split('.');return BigInt(a)*100000000n+BigInt(b.padEnd(8,'0'))}
function decimal(n){const sign=n<0n?'-':'';if(n<0n)n=-n;return sign+String(n/100000000n)+'.'+String(n%100000000n).padStart(8,'0')}
export async function buildReferralIncomeExport({month,query,context,actor}={}){
 month=reportMonth(month);if(typeof query!=='function')throw new ReferralError('REFERRAL_EXPORT_NOT_READY',503)
 const result=await query(referralIncomeExportSql,[month+'-01',REFERRAL_EXPORT_MAX_ROWS+1],{context,actor,readOnly:true})
 const rows=Array.isArray(result)?result:result?.rows
 if(!Array.isArray(rows))throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
 if(rows.length>REFERRAL_EXPORT_MAX_ROWS)throw new ReferralError('REFERRAL_EXPORT_LIMIT_EXCEEDED',413)
 let gross=0n,reversed=0n;const ids=new Set()
 const items=rows.map(r=>{const id=requireUuid(r.id),a=requireUuid(r.author_id),u=requireUuid(r.reader_id);if(ids.has(id))throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503);ids.add(id)
  const g=units(r.commission_diamonds),v=units(r.reversed_diamonds),paid=units(r.actual_paid_diamonds)
  if(v>g||g>paid)throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  const t=new Date(r.unlocked_at);if(!Number.isFinite(t.getTime()))throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  const local=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit'}).formatToParts(t);if(local.find(x=>x.type==='year').value+'-'+local.find(x=>x.type==='month').value!==month)throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  gross+=g;reversed+=v;return {id,author_id:a,reader_id:u,unlocked_at:t.toISOString(),actual_paid_diamonds:decimal(paid),commission_diamonds:decimal(g),reversed_diamonds:decimal(v),net_commission_diamonds:decimal(g-v)}
 })
 return {month,timezone:'Asia/Phnom_Penh',reportBasis:'unlock_month_cumulative_reversals',filename:`referral-income-${month}.xlsx`,rows:items,summary:{gross_commission_diamonds:decimal(gross),reversed_diamonds:decimal(reversed),net_commission_diamonds:decimal(gross-reversed),total_events:items.length}}
}

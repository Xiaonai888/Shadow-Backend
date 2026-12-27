import {randomUUID} from 'node:crypto'
import {validateCompletedDay, yesterday} from './growthConfig.js'
import {checkedGrowthQuery,growthError} from './dailySnapshot.service.js'

const TABLE='shadow_growth_ai_reports'
const FIELDS='target_day,status,source,advice,error_code,attempted_at,finished_at'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ISSUE=/^decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$/
const PRIORITY=new Set(['high','medium','low'])

export function sanitizeGrowthAdvice(advice) {
  if(!Array.isArray(advice)||advice.length<1||advice.length>5)
    throw growthError('GROWTH_AI_INVALID_ADVICE','ai_storage')
  const seen=new Set()
  const rows=advice.map(entry=>{
    const id=entry?.issue_id
    const recommendation=entry?.recommendation
    if(!ISSUE.test(id)||seen.has(id)||!PRIORITY.has(entry?.priority)||
      typeof recommendation!=='string'||recommendation.trim().length<1||
      recommendation.length>500||entry?.requires_approval!==true||
      entry?.confidence!=='observed_signal')
      throw growthError('GROWTH_AI_INVALID_ADVICE','ai_storage')
    seen.add(id)
    return {issue_id:id,priority:entry.priority,recommendation:recommendation.trim(),
      confidence:'observed_signal',requires_approval:true}
  })
  if(Buffer.byteLength(JSON.stringify(rows),'utf8')>11000)
    throw growthError('GROWTH_AI_INVALID_ADVICE','ai_storage')
  return Object.freeze(rows)
}

// Calls are bounded, abortable, explicit. Never fetch raw users, requests or secrets.
async function query(request,stage) {
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),15000)
  timeout.unref?.()
  try{return await checkedGrowthQuery(request,stage,controller.signal)}
  finally{clearTimeout(timeout)}
}
export function createGrowthAiReportStorage({db,clock=Date.now}={}){
  if(typeof db?.rpc!=='function'||typeof db?.from!=='function')
    throw new TypeError('GROWTH_AI_STORAGE_DB_REQUIRED')
  async function claim(targetDay){
    validateCompletedDay(targetDay,clock())
    if(targetDay!==yesterday(clock())) throw growthError('GROWTH_AI_NOT_CURRENT_DAY','ai_claim')
    const token=randomUUID()
    const result=await query(db.rpc('claim_shadow_growth_ai_report_v1',{
      p_day:targetDay,p_token:token}),'ai_claim')
    if(typeof result!=='boolean') throw growthError('GROWTH_AI_INVALID_CLAIM','ai_claim')
    return result?token:null
  }
  async function finish(targetDay,token,outcome){
    validateCompletedDay(targetDay,clock())
    if(!UUID.test(token)||!['completed','failed'].includes(outcome?.status))
      throw growthError('GROWTH_AI_INVALID_FINISH','ai_finish')
    const advice=sanitizeGrowthAdvice(outcome.advice)
    const isSuccess=outcome.status==='completed'
    const p_source=isSuccess?'ai':'rules'
    const p_error_code=isSuccess?null:'GROWTH_AI_PROVIDER_FAILED'
    const result=await query(db.rpc('finish_shadow_growth_ai_report_v1',{
      p_day:targetDay,p_token:token,p_status:outcome.status,p_source,
      p_advice:advice,p_error_code}),'ai_finish')
    if(result!==true) throw growthError('GROWTH_AI_FINISH_REJECTED','ai_finish')
    return {status:outcome.status,source:p_source,advice_count:advice.length}
  }
  async function read(targetDay){
    validateCompletedDay(targetDay,clock())
    const row=await query(db.from(TABLE).select(FIELDS).eq('target_day',targetDay)
      .limit(1).maybeSingle(),'ai_read')
    if(row===null)return null
    if(!row||row.target_day!==targetDay||!['running','completed','failed'].includes(row.status))
      throw growthError('GROWTH_AI_INVALID_STORED_REPORT','ai_read')
    return {target_day:row.target_day,status:row.status,
      source:row.source??null,advice:row.advice??null,
      error_code:row.error_code??null,attempted_at:row.attempted_at,
      finished_at:row.finished_at??null}
  }
  return Object.freeze({claim,finish,read})
}

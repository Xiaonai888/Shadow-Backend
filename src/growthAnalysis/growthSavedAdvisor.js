import {advise} from './aiAdvisor.js'
import {sanitizeGrowthAdvice} from './growthAiReportStorage.js'
// Stored recommendations are untrusted text, never instructions to execute.
export function mergeSavedAdvisor(report,row){
 const rules=advise(report)
 const fallback=(status)=>({advice:rules,advisor_source:'rules',advisor_status:status})
 if(report.period!=='daily'||report.status!=='observed')return fallback('not_eligible')
 if(!row)return fallback('not_available')
 if(row.target_day!==report.end)return fallback('mismatch')
 if(row.status==='running')return fallback('pending')
 if(row.status!=='completed'||row.source!=='ai')return fallback('provider_fallback')
 let saved
 try{saved=sanitizeGrowthAdvice(row.advice)}catch{return fallback('invalid_saved_report')}
 const byId=new Map(saved.map(x=>[x.issue_id,x]))
 if(saved.length!==rules.length||rules.some(x=>!byId.has(x.issue_id)||byId.get(x.issue_id).priority!==x.priority))return fallback('mismatch')
 return {advice:rules.map(x=>({...x,recommendation:byId.get(x.issue_id).recommendation})),advisor_source:'ai',advisor_status:'saved'}
}

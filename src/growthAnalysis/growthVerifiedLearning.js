import {isDay} from './growthConfig.js'
const outcomes=new Set(['closed_improved','closed_no_improvement','closed_inconclusive'])
const kinds=new Set(['technical_investigation','onboarding_review','content_update_review','campaign_review','manual_review'])
export function summarizeVerifiedLearning(rows,problemKey){
 if(!/^(daily|weekly|monthly):decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$/.test(problemKey)||!Array.isArray(rows)||rows.length>5) throw Error('GROWTH_INVALID_LEARNING')
 const seen=new Set()
 return rows.map(r=>{
 if(r?.problem_key!==problemKey||!kinds.has(r.action_kind)||seen.has(r.action_kind)||!outcomes.has(r.outcome)||typeof r.summary!=='string'||r.summary.length>500||!isDay(r.evidence?.after_end))throw Error('GROWTH_INVALID_LEARNING')
 seen.add(r.action_kind)
 return {kind:r.action_kind,summary:r.summary,outcome:r.outcome,observed_through:r.evidence.after_end,causal_proof:false,requires_approval:true}
 })
}

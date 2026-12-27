import {isDay} from './growthConfig.js'
const kinds=new Set(['technical_investigation','onboarding_review','content_update_review','campaign_review','manual_review'])
const outcomes=new Set(['closed_improved','closed_no_improvement','closed_inconclusive'])
export async function collectGrowthLearning(input,reader){
 const result=[]
 for(const issue of input.issues){
  try{
   const rows=await reader(`${input.period}:${issue.id}`)
   if(!Array.isArray(rows)||rows.length>5)continue
   result.push({issue_id:issue.id,lessons:rows.filter(r=>kinds.has(r.kind)&&outcomes.has(r.outcome)&&isDay(r.observed_through)&&r.observed_through<=input.end).map(r=>({kind:r.kind,outcome:r.outcome,observed_through:r.observed_through,causal_proof:false}))})
  }catch{result.push({issue_id:issue.id,status:'unavailable'})}
 }
 return result
}

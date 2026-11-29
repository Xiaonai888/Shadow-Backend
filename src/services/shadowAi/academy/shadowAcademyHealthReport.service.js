import { ACADEMY_ASSESSMENT_SKILLS,validateAcademyAssessmentRows } from './shadowAcademyAdaptiveFeedback.js'
import { summarizeAcademyHealth } from './shadowAcademyHealthModel.js'
import { academyReviewFault,invalidAcademyReview } from './shadowAcademyReviewRpc.js'
export function createShadowAcademyHealthReport({store,runtime,scheduler,now=Date.now}={}){
 if(typeof store?.read!=='function'||typeof store?.record!=='function'||typeof runtime?.adaptive?.listAssessments!=='function'||typeof runtime?.testIntelligence!=='function'||typeof scheduler?.status!=='function'||typeof now!=='function')throw new TypeError('Academy health dependencies required')
 return Object.freeze({record:input=>store.record(input),async read({days=7}={}){
  if(![7,30].includes(days))throw invalidAcademyReview()
  const [data,assessments]=await Promise.all([store.read(days),runtime.adaptive.listAssessments()])
  let checked,smoke
  try{
   checked=validateAcademyAssessmentRows(assessments,now())
   const test=runtime.testIntelligence()
   if(test?.kind!=='deterministic_regression_smoke'||!Number.isInteger(test.passed)||!Number.isInteger(test.total)||test.total<1||test.total>1000||test.passed<0||test.passed>test.total||test.measures_natural_language_quality!==false||test.measures_semantic_mastery!==false)throw new Error()
   smoke={kind:test.kind,passed:test.passed,total:test.total,score:Math.round(100*test.passed/test.total),measures_answer_quality:false}
  }catch{throw academyReviewFault()}
  const skills=ACADEMY_ASSESSMENT_SKILLS.map(skill=>{const row=checked.find(r=>r.skill===skill);return {skill,score:row?.score??null,assessed_at:row?.assessed_at??null,state:row?row.stale?'stale':'assessed':'unassessed'}})
  const fresh=skills.filter(r=>r.state==='assessed'),weak=fresh.filter(r=>r.score<75).sort((a,b)=>a.score-b.score)
  const current=scheduler.status()
  if(typeof current?.enabled!=='boolean')throw academyReviewFault()
  return {day:data.day,days,timezone:'Asia/Phnom_Penh',learning_enabled:current.enabled,summary:summarizeAcademyHealth(data.rows),daily:data.rows,smoke,quality:{source:'admin_synthetic_rubric',assessed_skills:fresh.length,total_skills:skills.length,average_assessed_score:fresh.length?Math.round(fresh.reduce((s,r)=>s+r.score,0)/fresh.length):null,skills,weak_skills:weak.map(r=>r.skill),automatic_accuracy_measured:false},generated_at:new Date(now()).toISOString()}
 }})
}

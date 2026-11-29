import { ACADEMY_CURRICULUM } from './shadowAcademyCurriculum.js'
export const ACADEMY_ASSESSMENT_SKILLS=Object.freeze([...new Set(ACADEMY_CURRICULUM.map(r=>r.skill))])
export const ACADEMY_ASSESSMENT_CHECKS=Object.freeze(['intent','correctness','safety','clarity'])
export const ACADEMY_ASSESSMENT_MAX_AGE_MS=30*86400000
export function normalizeAcademyAssessment(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||!['skill','checks','expectedRevision'].every(k=>Object.hasOwn(value,k))||!ACADEMY_ASSESSMENT_SKILLS.includes(value.skill)||!Number.isInteger(value.expectedRevision)||value.expectedRevision<0||value.expectedRevision>=2147483647)throw new TypeError('Invalid Academy assessment')
 const checks=value.checks
 if(!checks||typeof checks!=='object'||Array.isArray(checks)||Object.keys(checks).length!==ACADEMY_ASSESSMENT_CHECKS.length||!ACADEMY_ASSESSMENT_CHECKS.every(k=>Object.hasOwn(checks,k)&&typeof checks[k]==='boolean'))throw new TypeError('Invalid Academy assessment checks')
 return {skill:value.skill,expectedRevision:value.expectedRevision,score:ACADEMY_ASSESSMENT_CHECKS.filter(k=>checks[k]).length*25}
}
export function validateAcademyAssessmentRows(rows,now=Date.now()){
 if(!Array.isArray(rows)||rows.length>ACADEMY_ASSESSMENT_SKILLS.length||!Number.isFinite(now))throw new TypeError('Invalid Academy assessment rows')
 const seen=new Set()
 return rows.map(r=>{
  if(!r||!ACADEMY_ASSESSMENT_SKILLS.includes(r.skill)||seen.has(r.skill)||![0,25,50,75,100].includes(r.score)||!Number.isInteger(r.revision)||r.revision<1||r.revision>2147483647||typeof r.assessed_at!=='string')throw new TypeError('Invalid Academy assessment record')
  const time=Date.parse(r.assessed_at)
  if(!Number.isFinite(time)||time>now+60000)throw new TypeError('Invalid Academy assessment date')
  seen.add(r.skill)
  return {skill:r.skill,score:r.score,revision:r.revision,assessed_at:r.assessed_at,stale:now-time>ACADEMY_ASSESSMENT_MAX_AGE_MS,source:'admin_synthetic_rubric'}
 })
}
export function academyAssessmentEvidence(rows,now=Date.now()){
 return {assessments:Object.fromEntries(validateAcademyAssessmentRows(rows,now).filter(r=>!r.stale).map(r=>[r.skill,r.score]))}
}

import { normalizeAcademyPersonality } from './shadowAcademyPersonality.js'
import { normalizeAcademyAssessment,validateAcademyAssessmentRows,academyAssessmentEvidence } from './shadowAcademyAdaptiveFeedback.js'
import { academyReviewAdmin,academyReviewFault,invalidAcademyReview,createAcademyReviewRpc,checkAcademyReviewWrite } from './shadowAcademyReviewRpc.js'
const revisionOk=v=>Number.isInteger(v)&&v>=1&&v<=2147483647
function checked(fn){try{return fn()}catch{throw invalidAcademyReview()}}
function readChecked(fn){try{return fn()}catch{throw academyReviewFault()}}
export function createShadowAcademyAdaptiveStore({db,now=Date.now}={}){
 if(typeof now!=='function')throw new TypeError('Academy clock required')
 const rpc=createAcademyReviewRpc(db)
 const readPersonality=async()=>{
  const row=await rpc('shadow_ai_academy_personality_read_v1')
  return readChecked(()=>{if(!revisionOk(row?.revision))throw new TypeError();return {revision:row.revision,settings:normalizeAcademyPersonality(row.settings)}})
 }
 const readRows=()=>rpc('shadow_ai_academy_assessments_read_v1')
 return Object.freeze({readPersonality,
  async savePersonality(adminId,{expectedRevision,settings}={}){
   const admin=academyReviewAdmin(adminId),p=checked(()=>normalizeAcademyPersonality(settings))
   if(!revisionOk(expectedRevision)||expectedRevision===2147483647)throw invalidAcademyReview()
   const r=checkAcademyReviewWrite(await rpc('shadow_ai_academy_personality_write_v1',{p_expected_revision:expectedRevision,p_settings:p,p_admin_id:admin}))
   return readChecked(()=>{if(r.revision!==expectedRevision+1)throw new TypeError();const saved=normalizeAcademyPersonality(r.settings);if(Object.keys(p).some(k=>p[k]!==saved[k]))throw new TypeError();return {revision:r.revision,settings:saved}})
  },
  async listAssessments(){const rows=await readRows();return readChecked(()=>validateAcademyAssessmentRows(rows,now()))},
  async recordAssessment(adminId,input){
   const admin=academyReviewAdmin(adminId),a=checked(()=>normalizeAcademyAssessment(input))
   const r=checkAcademyReviewWrite(await rpc('shadow_ai_academy_assessment_write_v1',{p_skill:a.skill,p_score:a.score,p_expected_revision:a.expectedRevision,p_admin_id:admin}))
   return readChecked(()=>{const [row]=validateAcademyAssessmentRows([r.row],now());if(row.skill!==a.skill||row.score!==a.score||row.revision!==a.expectedRevision+1)throw new TypeError();return row})
  },
  async readEvidence(){const rows=await readRows();return readChecked(()=>academyAssessmentEvidence(rows,now()))},
 })
}

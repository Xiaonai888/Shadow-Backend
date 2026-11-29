import { getAcademyObjective } from './shadowAcademyCurriculum.js'
import { normalizeAcademyLesson } from './shadowAcademyLessonMemory.js'
import { compileAcademySkillProfiles,createShadowAcademySkillEngine } from './shadowAcademySkillEngine.js'
import { academyReviewFault,invalidAcademyReview,academyReviewAdmin,createAcademyReviewRpc,checkAcademyReviewWrite } from './shadowAcademyReviewRpc.js'

const statuses=['pending_review','approved','rejected']
const transitions={approve:['pending_review','approved'],reject:['pending_review','rejected'],retry:['rejected','retry_allowed'],revoke:['approved','rejected']}
const dayOk=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(v)&&Number.isFinite(Date.parse(`${v}T00:00:00Z`))&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v
function reviewRow(row){
 if(!row||!getAcademyObjective(row.objective_id)||!statuses.includes(row.status)||!dayOk(row.run_day))throw invalidAcademyReview()
 let lesson
 try{lesson=normalizeAcademyLesson(row.lesson)}catch{throw invalidAcademyReview()}
 if(lesson.objective_id!==row.objective_id)throw invalidAcademyReview()
 return {objective_id:row.objective_id,status:row.status,run_day:row.run_day,lesson}
}
export function createShadowAcademyLessonReview({db}={}){
 const rpc=createAcademyReviewRpc(db)
 return Object.freeze({
  async list({status='pending_review',after=null,limit=10}={}){
   if(!statuses.includes(status)||(after!==null&&!getAcademyObjective(after))||!Number.isInteger(limit)||limit<1||limit>10)throw invalidAcademyReview()
   const result=await rpc('shadow_ai_academy_review_list_v1',{p_status:status,p_after:after,p_limit:limit})
   if(!result||!Array.isArray(result.rows)||result.rows.length>limit||typeof result.has_more!=='boolean'||(result.has_more?!getAcademyObjective(result.next_after):result.next_after!==null))throw academyReviewFault()
   try{const rows=result.rows.map(reviewRow);if(rows.some(row=>row.status!==status))throw invalidAcademyReview();return {...result,rows}}catch{throw academyReviewFault()}
  },
  async review(adminId,{expected,action,profiles=[]}={}){
   const admin=academyReviewAdmin(adminId),row=reviewRow(expected)
   if(!Object.hasOwn(transitions,action)||transitions[action][0]!==row.status||!Array.isArray(profiles)||profiles.length>5||(action!=='approve'&&profiles.length))throw invalidAcademyReview()
   if(profiles.some(p=>!p||p.reviewed_for_reader!==true||Object.keys(p).some(k=>!['language','patterns','reviewed_for_reader'].includes(k))))throw invalidAcademyReview()
   try{compileAcademySkillProfiles(profiles.map(p=>({objective_id:row.objective_id,status:'approved',reviewed_for_reader:true,version:1,language:p.language,intent:'greeting',patterns:p.patterns,lesson:row.lesson})))}catch{throw invalidAcademyReview()}
   const result=checkAcademyReviewWrite(await rpc('shadow_ai_academy_review_v1',{p_objective_id:row.objective_id,p_expected_status:row.status,p_expected_day:row.run_day,p_expected_lesson:row.lesson,p_action:action,p_profiles:profiles.map(p=>({language:p.language,patterns:p.patterns.map(x=>x.normalize('NFC').trim())})),p_admin_id:admin}))
   if(result.objective_id!==row.objective_id||result.status!==transitions[action][1])throw academyReviewFault()
   return {objective_id:result.objective_id,status:result.status}
  },
  async readApprovedProfiles(){
   const result=await rpc('shadow_ai_academy_reader_profiles_v1')
   if(!Array.isArray(result)||result.length>5)throw academyReviewFault()
   try{compileAcademySkillProfiles(result)}catch{throw academyReviewFault()}
   return result
  },
 })
}
export async function createAcademyReviewedSkillEngine(review){
 if(typeof review?.readApprovedProfiles!=='function')throw new TypeError('Academy review required')
 return createShadowAcademySkillEngine({approvedProfiles:await review.readApprovedProfiles()})
}

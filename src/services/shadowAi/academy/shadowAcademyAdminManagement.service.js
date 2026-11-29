import { ACADEMY_CURRICULUM, ACADEMY_CURRICULUM_VERSION,getAcademyObjective } from './shadowAcademyCurriculum.js'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { createAcademyReviewRpc,academyReviewFault,invalidAcademyReview,academyReviewAdmin,checkAcademyReviewWrite } from './shadowAcademyReviewRpc.js'
import { validAcademyStoryId } from './shadowAcademyStoryInput.js'

const statuses=['queued','in_progress','pending_review','approved','covered','rejected','retry_allowed']
const dayOk=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(v)&&Number.isFinite(Date.parse(`${v}T00:00:00Z`))&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v
const versionOk=v=>Number.isInteger(v)&&v>=1&&v<=2147483646
const limitOk=v=>Number.isInteger(v)&&v>=1&&v<=30
function checkPage(result,limit,cursorOk){
 if(!result||!Array.isArray(result.rows)||result.rows.length>limit||typeof result.has_more!=='boolean'||(result.has_more?!cursorOk(result.next_before)||result.rows.length!==limit:result.next_before!==null))throw academyReviewFault()
 return result
}
export function createShadowAcademyAdminManagement({runtime,db,scheduler}={}){
 if(typeof runtime?.queue?.state!=='function'||typeof runtime?.knowledgeStore?.read!=='function'||typeof scheduler?.status!=='function')throw new TypeError('Academy admin dependencies required')
 const rpc=createAcademyReviewRpc(db)
 return Object.freeze({
  async overview(){
   const {records,queueSize}=await runtime.queue.state()
   const counts=Object.fromEntries(statuses.map(s=>[s,records.filter(r=>r.status===s).length]))
   return {scope:'general_intelligence',curriculum_version:ACADEMY_CURRICULUM_VERSION,total_objectives:ACADEMY_CURRICULUM.length,queue_size:queueSize,counts,scheduler:scheduler.status(),resources:runtime.resourceStatus(),reader_fallback_enabled:false}
  },
  curriculum:()=>({version:ACADEMY_CURRICULUM_VERSION,objectives:ACADEMY_CURRICULUM}),
  async listQueue({status=null,after=null,limit=10}={}){
   if((status!==null&&!statuses.includes(status))||(after!==null&&!getAcademyObjective(after))||!limitOk(limit))throw invalidAcademyReview()
   const {records}=await runtime.queue.state()
   const candidates=records.filter(r=>(status===null||r.status===status)&&(after===null||r.objective_id>after)).sort((a,b)=>a.objective_id<b.objective_id?-1:a.objective_id>b.objective_id?1:0).slice(0,limit+1)
   const rows=candidates.slice(0,limit).map(r=>({...generateAcademyQuestion(r.objective_id),status:r.status}))
   const has_more=candidates.length>limit
   return {rows,has_more,next_after:has_more?rows.at(-1).objective_id:null}
  },
  async learningHistory({before=null,limit=10}={}){
   if((before!==null&&!dayOk(before))||!limitOk(limit))throw invalidAcademyReview()
   const result=checkPage(await rpc('shadow_ai_academy_run_history_v1',{p_before:before,p_limit:limit}),limit,dayOk)
   if(result.rows.some(r=>!dayOk(r?.day)||!['running','completed','partial','failed','abandoned'].includes(r.status)||!Number.isInteger(r.question_count)||r.question_count<1||r.question_count>10||!Number.isInteger(r.saved_count)||r.saved_count<0||r.saved_count>r.question_count))throw academyReviewFault()
   return result
  },
  async sourceHistory(id,{before=null,limit=10}={}){
   if(!validAcademyStoryId(id)||(before!==null&&!versionOk(before))||!limitOk(limit))throw invalidAcademyReview()
   const result=checkPage(await rpc('shadow_ai_academy_source_history_v1',{p_id:id,p_before:before,p_limit:limit}),limit,versionOk)
   if(result.rows.some(r=>!versionOk(r?.version)||typeof r.deleted!=='boolean'||typeof r.title!=='string'))throw academyReviewFault()
   return result
  },
  async rollbackSource(adminId,id,{expected_version,source_version}={}){
   if(!validAcademyStoryId(id)||!versionOk(expected_version)||!versionOk(source_version)||source_version>=expected_version)throw invalidAcademyReview()
   const result=checkAcademyReviewWrite(await rpc('shadow_ai_academy_source_rollback_v1',{p_id:id,p_expected_version:expected_version,p_source_version:source_version,p_admin_id:academyReviewAdmin(adminId)}))
   if(result.id!==id.toLowerCase()||result.version!==expected_version+1||result.deleted!==false)throw academyReviewFault()
   return {id:result.id,version:result.version,deleted:false}
  },
 })
}

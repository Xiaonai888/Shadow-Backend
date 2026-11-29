import { ACADEMY_CURRICULUM_VERSION,getAcademyObjective } from './shadowAcademyCurriculum.js'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { createAcademyLearningDedup } from './shadowAcademyLearningDedup.js'
import { normalizeAcademyLessonBatch } from './shadowAcademyLessonMemory.js'

const invalid=()=>Object.assign(new Error('Invalid Academy queue request'),{code:'SHADOW_AI_ACADEMY_INVALID',statusCode:400})
const unavailable=()=>Object.assign(new Error('Academy queue unavailable'),{code:'SHADOW_AI_ACADEMY_UNAVAILABLE',statusCode:503})
const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(v)&&Number.isFinite(Date.parse(`${v}T00:00:00Z`))&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v
const validLimit=v=>Number.isInteger(v)&&v>=1&&v<=10
function validRecord(row){return row&&getAcademyObjective(row.objective_id)&&row.question_key===generateAcademyQuestion(row.objective_id).question_key}
export function createShadowAcademyLearningQueue({db}={}){
  if(typeof db?.rpc!=='function')throw new TypeError('Academy database required')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000))}catch{throw unavailable()}
    if(result?.error){if(result.error.code==='22023')throw invalid();throw unavailable()}
    if(!result||!Object.hasOwn(result,'data'))throw unavailable()
    return result.data
  }
  return Object.freeze({
    async state(){
      const result=await rpc('shadow_ai_academy_learning_state_v1',{})
      if(!result||!Array.isArray(result.records)||result.records.length>1000||!Number.isInteger(result.queue_size)||result.queue_size<0||result.queue_size>30||!result.records.every(validRecord)||result.records.filter(x=>['queued','in_progress'].includes(x.status)).length!==result.queue_size)throw unavailable()
      try{createAcademyLearningDedup({records:result.records})}catch{throw unavailable()}
      return {records:result.records.map(({objective_id,question_key,status})=>({objective_id,question_key,status})),queueSize:result.queue_size}
    },
    async enqueue(questions){
      if(!Array.isArray(questions)||questions.length>10)throw invalid()
      const seen=new Set()
      const rows=questions.map(q=>{
        if(!validRecord(q)||q.question!==generateAcademyQuestion(q.objective_id).question||q.curriculum_version!==ACADEMY_CURRICULUM_VERSION||!Number.isFinite(q.priority)||q.priority<0||q.priority>300||seen.has(q.objective_id))throw invalid()
        seen.add(q.objective_id)
        return {objective_id:q.objective_id,question_key:q.question_key,curriculum_version:q.curriculum_version,priority:Math.round(q.priority)}
      })
      if(!rows.length)return 0
      const result=await rpc('shadow_ai_academy_enqueue_v1',{p_questions:rows})
      if(!Number.isInteger(result)||result<0||result>rows.length)throw unavailable()
      return result
    },
    async claim(day,limit=10,{coveredIds=[],excludedIds=[]}={}){
      const validIds=ids=>Array.isArray(ids)&&ids.length<=1000&&new Set(ids).size===ids.length&&ids.every(id=>getAcademyObjective(id))
      if(!validDay(day)||!validLimit(limit)||!validIds(coveredIds)||!validIds(excludedIds))throw invalid()
      const result=await rpc('shadow_ai_academy_claim_batch_v1',{p_day:day,p_limit:limit,p_covered_ids:coveredIds,p_excluded_ids:excludedIds})
      if(!result||!['claimed','already_claimed','nothing_to_learn'].includes(result.status)||!Array.isArray(result.questions)||result.questions.length>limit||!result.questions.every(r=>validRecord(r)&&r.curriculum_version===ACADEMY_CURRICULUM_VERSION&&!coveredIds.includes(r.objective_id)&&!excludedIds.includes(r.objective_id))||new Set(result.questions.map(r=>r.objective_id)).size!==result.questions.length||(result.status==='claimed')!==Boolean(result.questions.length))throw unavailable()
      return {status:result.status,questions:result.questions.map(r=>generateAcademyQuestion(r.objective_id))}
    },
    async finish(day,objectiveIds,values){
      if(!validDay(day))throw invalid()
      let lessons
      try{lessons=normalizeAcademyLessonBatch(values,objectiveIds)}catch{throw invalid()}
      const result=await rpc('shadow_ai_academy_finish_batch_v1',{p_day:day,p_lessons:lessons})
      const expected=lessons.length===objectiveIds.length?'completed':lessons.length?'partial':'failed'
      if(!result||!Number.isInteger(result.saved)||(result.status==='not_running'?result.saved!==0:result.status!==expected||result.saved!==lessons.length))throw unavailable()
      return {status:result.status,saved:result.saved}
    },
  })
}

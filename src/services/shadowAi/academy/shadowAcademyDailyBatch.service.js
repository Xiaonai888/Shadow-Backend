import { academyHealthErrorCode } from './shadowAcademyHealthModel.js'
import { ACADEMY_CURRICULUM } from './shadowAcademyCurriculum.js'
import { academyQuestionKey,generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { planAcademyLearning } from './shadowAcademyLearningDirector.js'
import { normalizeAcademyLesson } from './shadowAcademyLessonMemory.js'

const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'})
export function academyLearningWindow(ms){
  if(!Number.isFinite(ms)||!Number.isFinite(new Date(ms).getTime()))throw new TypeError('Invalid Academy learning time')
  const parts=Object.fromEntries(clock.formatToParts(ms).map(p=>[p.type,p.value]))
  return {day:`${parts.year}-${parts.month}-${parts.day}`,due:parts.hour==='02'}
}
export function createShadowAcademyDailyBatch({queue,teachBatch,readEvidence=async()=>({}),readHttpAttempts=()=>null,now=Date.now,env=process.env}={}){
  if([queue?.state,queue?.enqueue,queue?.claim,queue?.finish,teachBatch,readEvidence,readHttpAttempts,now].some(fn=>typeof fn!=='function'))throw new TypeError('Academy batch dependencies required')
  let busy=false
  const summary=(status,extra={})=>({scope:'general_intelligence',status,teacher_calls:0,lessons_pending:0,knowledge_published:false,reader_fallback_enabled:false,...extra})
  return async function run(){
    if(env.SHADOW_ACADEMY_BATCH_LEARNING_ENABLED!=='true'||env.SHADOW_GEMINI_ENABLED!=='true'||env.SHADOW_GEMINI_FREE_PROJECT_CONFIRMED!=='true'||env.SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED!=='true')return summary('disabled')
    const {day,due}=academyLearningWindow(now())
    if(!due)return summary('outside_window',{day})
    if(busy)return summary('busy',{day})
    busy=true
    let calls=0,stage='queue_state',teacherError=null
    const started=now()
    const observed=(status,extra={},errorCode=null,failedStage=stage)=>{
      let httpAttempts=calls===0?0:null
      if(calls){try{const n=readHttpAttempts();if(n===0||n===1)httpAttempts=n}catch{}}
      const elapsed=now()-started
      const duration=Number.isFinite(elapsed)?Math.min(3600000,Math.max(0,Math.round(elapsed))):0
      return summary(status,{day,teacher_calls:calls,...extra,health:{day,status,stage:failedStage,error_code:errorCode,teacher_calls:calls,http_attempts:httpAttempts,duration_ms:duration}})
    }
    try{
      const state=await queue.state()
      stage='assessment'
      const evidence=await readEvidence()
      stage='planning'
      const plan=planAcademyLearning({...state,answeredObjectiveIds:evidence.answeredObjectiveIds??[],answeredQuestions:evidence.answeredQuestions??[],assessments:evidence.assessments??{}})
      if(plan.questions.length){stage='enqueue';await queue.enqueue(plan.questions)}
      stage='planning'
      const coveredIds=[...new Set(evidence.answeredObjectiveIds??[])]
      const knownKeys=new Set((evidence.answeredQuestions??[]).map(academyQuestionKey))
      const excludedIds=ACADEMY_CURRICULUM.filter(o=>knownKeys.has(generateAcademyQuestion(o.id).question_key)).map(o=>o.id)
      stage='claim'
      const claim=await queue.claim(day,10,{coveredIds,excludedIds})
      if(claim.status==='nothing_to_learn')return observed(claim.status)
      if(claim.status!=='claimed')return summary(claim.status,{day})
      const ids=claim.questions.map(q=>q.objective_id),allowed=new Set(ids),seen=new Set(),duplicates=new Set(),accepted=new Map()
      let raw
      stage='teacher'
      try{calls++;raw=await teachBatch({day,questions:claim.questions})}catch(error){raw=null;teacherError=academyHealthErrorCode(error)}
      stage='verification'
      if(Array.isArray(raw)&&raw.length<=10){
        for(const value of raw){
          if(!allowed.has(value?.objective_id))continue
          const id=value.objective_id
          if(seen.has(id)){duplicates.add(id);accepted.delete(id);continue}
          seen.add(id)
          try{accepted.set(id,normalizeAcademyLesson(value))}catch{}
        }
      }
      const lessons=[...accepted.values()].filter(x=>!duplicates.has(x.objective_id))
      stage='finish'
      const finished=await queue.finish(day,ids,lessons)
      const extra={lessons_pending:finished.saved}
      if(finished.status==='completed')return observed(finished.status,extra,null,'complete')
      if(finished.status==='not_running')return observed(finished.status,extra,'SHADOW_AI_ACADEMY_RUN_NOT_RUNNING')
      return observed(finished.status,extra,teacherError??'SHADOW_AI_ACADEMY_LESSON_REJECTED',teacherError?'teacher':'verification')
    }catch(error){return observed('learning_unavailable',{},academyHealthErrorCode(error))}
    finally{busy=false}
  }
}

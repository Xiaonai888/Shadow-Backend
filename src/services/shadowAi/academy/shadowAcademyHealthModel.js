export const HEALTH_STATUSES=Object.freeze(['completed','partial','failed','learning_unavailable','not_running','nothing_to_learn'])
export const HEALTH_STAGES=Object.freeze(['queue_state','assessment','planning','enqueue','claim','teacher','verification','finish','complete','unknown'])
export const HEALTH_CODES=Object.freeze(['SHADOW_AI_ACADEMY_UNAVAILABLE','SHADOW_AI_ACADEMY_INVALID','SHADOW_AI_ACADEMY_TEACHER_DISABLED','SHADOW_AI_ACADEMY_TEACHER_BUSY','SHADOW_AI_ACADEMY_TEACHER_INPUT_INVALID','SHADOW_AI_ACADEMY_TEACHER_QUOTA_UNAVAILABLE','SHADOW_AI_ACADEMY_TEACHER_QUOTA','SHADOW_AI_ACADEMY_TEACHER_PROVIDER_LIMIT','SHADOW_AI_ACADEMY_TEACHER_PROVIDER_ERROR','SHADOW_AI_ACADEMY_TEACHER_RESPONSE_INVALID','SHADOW_AI_ACADEMY_TEACHER_UNAVAILABLE','SHADOW_AI_ACADEMY_LESSON_REJECTED','SHADOW_AI_ACADEMY_RUN_NOT_RUNNING','SHADOW_AI_GEMINI_DISABLED','SHADOW_AI_GEMINI_FREE_PROJECT_REQUIRED','SHADOW_AI_GEMINI_NOT_CONFIGURED','SHADOW_AI_GEMINI_LIMIT_INVALID','SHADOW_AI_ACADEMY_UNKNOWN_FAILURE'])
const RUN_STATUSES=['running','completed','partial','failed','abandoned']
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max
export const healthDayValid=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(v)&&Number.isFinite(Date.parse(`${v}T00:00:00Z`))&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v
export function academyHealthErrorCode(error){return HEALTH_CODES.includes(error?.code)?error.code:'SHADOW_AI_ACADEMY_UNKNOWN_FAILURE'}
export function normalizeAcademyHealthObservation(input){
 const keys=['day','status','stage','error_code','teacher_calls','http_attempts','duration_ms']
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||!keys.every(k=>Object.hasOwn(input,k))||!healthDayValid(input.day)||!HEALTH_STATUSES.includes(input.status)||!HEALTH_STAGES.includes(input.stage)||!integer(input.teacher_calls,0,1)||!(input.http_attempts===null||integer(input.http_attempts,0,input.teacher_calls))||!integer(input.duration_ms,0,3600000))throw new TypeError('Invalid Academy health observation')
 const success=['completed','nothing_to_learn'].includes(input.status)
 if(success?input.error_code!==null:!HEALTH_CODES.includes(input.error_code))throw new TypeError('Invalid Academy health error')
 if(input.status==='nothing_to_learn'&&input.teacher_calls!==0)throw new TypeError('Invalid Academy skipped observation')
 return Object.fromEntries(keys.map(k=>[k,input[k]]))
}
const validTime=v=>v===null||(typeof v==='string'&&Number.isFinite(Date.parse(v)))
export function normalizeAcademyHealthRows(value,days){
 if(![7,30].includes(days)||!healthDayValid(value?.day)||!Array.isArray(value.rows)||value.rows.length!==days)throw new TypeError('Invalid Academy health rows')
 return value.rows.map((r,i)=>{
  const day=new Date(Date.parse(`${value.day}T00:00:00Z`)-i*86400000).toISOString().slice(0,10)
  if(r?.day!==day||!(r.run_status===null||RUN_STATUSES.includes(r.run_status))||![r.recorded_at,r.started_at,r.finished_at].every(validTime))throw new TypeError('Invalid Academy health row')
  if(r.run_status===null?(r.question_count!==null||r.saved_count!==null||r.started_at!==null||r.finished_at!==null):(!integer(r.question_count,1,10)||(r.run_status==='running'?r.saved_count!==null:!integer(r.saved_count,0,r.question_count))))throw new TypeError('Invalid Academy run counts')
  let observation=null
  if(r.observed_status===null){if([r.stage,r.error_code,r.teacher_calls,r.http_attempts,r.duration_ms,r.recorded_at].some(v=>v!==null))throw new TypeError('Invalid missing observation')}
  else{observation=normalizeAcademyHealthObservation({day,status:r.observed_status,stage:r.stage,error_code:r.error_code,teacher_calls:r.teacher_calls,http_attempts:r.http_attempts,duration_ms:r.duration_ms});if(r.recorded_at===null)throw new TypeError('Missing observation time')}
  const status=r.run_status??observation?.status??'not_observed'
  return {day,status,run_status:r.run_status,observed_status:r.observed_status,question_count:r.question_count,saved_count:r.saved_count,stage:r.stage,error_code:r.error_code,teacher_calls:r.teacher_calls,http_attempts:r.http_attempts,duration_ms:r.duration_ms,recorded_at:r.recorded_at,started_at:r.started_at,finished_at:r.finished_at}
 })
}
export function summarizeAcademyHealth(rows){
 const terminal=rows.filter(r=>['completed','partial','failed','abandoned'].includes(r.run_status))
 const observed=rows.filter(r=>r.status!=='not_observed')
 const measured=rows.filter(r=>r.http_attempts!==null)
 const invoked=rows.filter(r=>r.teacher_calls!==null)
 const sum=(a,key)=>a.reduce((total,r)=>total+(r[key]??0),0)
 return {observed_days:observed.length,unobserved_days:rows.length-observed.length,completed_days:rows.filter(r=>r.status==='completed').length,attention_days:rows.filter(r=>['partial','failed','abandoned','learning_unavailable','not_running'].includes(r.status)||(r.status==='running'&&['learning_unavailable','not_running'].includes(r.observed_status))).length,questions_in_finished_runs:sum(terminal,'question_count'),lessons_saved:sum(terminal,'saved_count'),lessons_not_saved:sum(terminal,'question_count')-sum(terminal,'saved_count'),teacher_invocations_observed:invoked.length?sum(invoked,'teacher_calls'):null,teacher_observation_days:invoked.length,provider_http_attempts_observed:measured.length?sum(measured,'http_attempts'):null,provider_observation_days:measured.length,reader_answer_accuracy:null,reader_response_time_ms:null}
}

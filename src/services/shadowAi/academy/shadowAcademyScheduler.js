const flags=['SHADOW_GEMINI_ENABLED','SHADOW_GEMINI_FREE_PROJECT_CONFIRMED','SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED']
export function academySchedulerEnabled(env=process.env){return env.SHADOW_ACADEMY_BATCH_LEARNING_ENABLED==='true'&&flags.every(key=>env[key]==='true')}
export function createShadowAcademyScheduler({runtime,createScheduler,env=process.env,now=Date.now,schedule=setTimeout,cancel=clearTimeout,onError=()=>{},recordHealth=async()=>{}}={}){
 if(typeof runtime?.runDailyLearning!=='function'||[createScheduler,now,schedule,cancel,onError,recordHealth].some(v=>typeof v!=='function'))throw new TypeError('Academy scheduler dependencies required')
 const mapped={}
 for(const key of flags)Object.defineProperty(mapped,key,{get:()=>env[key]})
 Object.defineProperty(mapped,'SHADOW_GEMINI_BATCH_LEARNING_ENABLED',{get:()=>env.SHADOW_ACADEMY_BATCH_LEARNING_ENABLED})
 let last=null
 const report=()=>{try{onError({code:'SHADOW_AI_ACADEMY_DAILY_LEARNING_FAILED'})}catch{}}
 const scheduler=createScheduler({env:mapped,now,schedule,cancel,onError:report,runDailyLearning:async()=>{
  const result=await runtime.runDailyLearning()
  last={day:result?.day??null,status:result?.status??'learning_unavailable',teacher_calls:result?.teacher_calls??0,lessons_pending:result?.lessons_pending??0}
  if(result?.health){try{await recordHealth(result.health)}catch{try{onError({code:'SHADOW_AI_ACADEMY_HEALTH_WRITE_FAILED'})}catch{}}}
  if(['failed','partial','learning_unavailable','not_running'].includes(last.status))report()
  return result?.status==='learning_unavailable'?{status:'academy_unavailable'}:result
 }})
 if(typeof scheduler?.start!=='function'||typeof scheduler?.stop!=='function')throw new TypeError('Shared scheduler required')
 return Object.freeze({start:()=>scheduler.start(),stop:()=>scheduler.stop(),status:()=>({enabled:academySchedulerEnabled(env),timezone:'Asia/Phnom_Penh',window:'02:00–03:00',max_questions:10,max_teacher_calls:1,last_process_result:last?{...last}:null})})
}

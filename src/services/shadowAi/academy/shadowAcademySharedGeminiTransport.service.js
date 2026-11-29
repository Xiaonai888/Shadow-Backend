import { shadowGeminiConfig } from '../gemini/shadowGeminiConfig.js'
import { buildAcademyGeminiBatch,ACADEMY_GEMINI_LIMITS } from './shadowAcademyGeminiBatchPrompt.js'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { isDeepStrictEqual } from 'node:util'

const fault=(code,statusCode=503)=>Object.assign(new Error(code),{code,statusCode})
function validateBody(body,maxResponseBytes){
 try{
  if(maxResponseBytes!==ACADEMY_GEMINI_LIMITS.maxResponseBytes||Buffer.byteLength(JSON.stringify(body),'utf8')>ACADEMY_GEMINI_LIMITS.maxRequestBytes)throw new Error()
  const {questions}=JSON.parse(body.contents[0].parts[0].text)
  const expected=buildAcademyGeminiBatch({questions:questions.map(q=>generateAcademyQuestion(q.objective_id))}).body
  if(!isDeepStrictEqual(body,expected))throw new Error()
 }catch{throw fault('SHADOW_AI_ACADEMY_TEACHER_INPUT_INVALID',400)}
}
async function readBounded(response,limit){
 if(!response.body||Number(response.headers.get('content-length')||0)>limit){await response.body?.cancel().catch(()=>{});throw fault('SHADOW_AI_ACADEMY_TEACHER_RESPONSE_INVALID')}
 const reader=response.body.getReader(),chunks=[]
 let size=0
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw fault('SHADOW_AI_ACADEMY_TEACHER_RESPONSE_INVALID');chunks.push(Buffer.from(value))}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
 }catch{throw fault('SHADOW_AI_ACADEMY_TEACHER_RESPONSE_INVALID')}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
export function createAcademySharedGeminiTransport({db,env=process.env,fetchImpl=globalThis.fetch,onHttpAttempt=()=>{}}={}){
 if(typeof db?.rpc!=='function'||typeof fetchImpl!=='function'||typeof onHttpAttempt!=='function')throw new TypeError('Academy Gemini dependencies required')
 let busy=false
 return async function generateStructured({body,maxResponseBytes}={}){
  if(env.SHADOW_ACADEMY_BATCH_LEARNING_ENABLED!=='true'||env.SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED!=='true')throw fault('SHADOW_AI_ACADEMY_TEACHER_DISABLED')
  const config=shadowGeminiConfig(env)
  validateBody(body,maxResponseBytes)
  if(busy)throw fault('SHADOW_AI_ACADEMY_TEACHER_BUSY',429)
  busy=true
  try{
   const {data,error}=await db.rpc('shadow_ai_gemini_reserve_v1',{p_daily_limit:config.dailyLimit}).abortSignal(AbortSignal.timeout(5000))
   if(error||typeof data!=='boolean')throw fault('SHADOW_AI_ACADEMY_TEACHER_QUOTA_UNAVAILABLE')
   if(!data)throw fault('SHADOW_AI_ACADEMY_TEACHER_QUOTA',429)
   try{onHttpAttempt()}catch{}
   const response=await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),headers:{'Content-Type':'application/json','x-goog-api-key':config.apiKey},body:JSON.stringify(body)})
   if(!response.ok){await response.body?.cancel().catch(()=>{});throw fault(response.status===429?'SHADOW_AI_ACADEMY_TEACHER_PROVIDER_LIMIT':'SHADOW_AI_ACADEMY_TEACHER_PROVIDER_ERROR',response.status===429?429:503)}
   return await readBounded(response,maxResponseBytes)
  }catch(e){if(/^SHADOW_AI_ACADEMY_TEACHER_[A-Z_]+$/u.test(e?.code??''))throw e;throw fault('SHADOW_AI_ACADEMY_TEACHER_UNAVAILABLE')}
  finally{busy=false}
 }
}

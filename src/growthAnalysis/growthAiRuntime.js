import {createGrowthVerifiedLearningReader} from './growthVerifiedLearningRead.js'
import {growthAiPolicy} from './growthAiPolicy.js'
import {createGrowthAiAdvisor} from './growthAiAdvisor.service.js'
import {createGrowthAiReportStorage} from './growthAiReportStorage.js'
import {yesterday} from './growthConfig.js'
import {buildGrowthAdvisorInput} from './growthAdvisorInput.js'

// Claim happens BEFORE provider invocation; storage errors fail closed.
// Do not invoke from GET routes. No timers, retries or requests at construction.
export function createGrowthAiRuntime({db,clock=Date.now,env=process.env,fetcher,
  services={}}={}) {
  const policy=growthAiPolicy(env)
  if(!policy.enabled) return Object.freeze({run:async()=>({status:'disabled'})})
  const storage=services.storage??createGrowthAiReportStorage({db,clock})
  const advisor=services.advisor??createGrowthAiAdvisor({env,clock,fetcher,learningReader:services.learningReader??(db?.from?createGrowthVerifiedLearningReader({db,clock}):undefined)})
  if(typeof storage.claim!=='function'||typeof storage.finish!=='function'||typeof advisor!=='function')
    throw new TypeError('GROWTH_AI_RUNTIME_DEPENDENCIES_REQUIRED')
  let running=null
  async function run(report){
    const input=buildGrowthAdvisorInput(report)
    if(input.period!=='daily'||input.coverage!=='observed'||input.issues.length===0)
      return {status:'skipped'}
    if(input.end!==yesterday(clock()))return {status:'skipped',reason:'not_current_day'}
    if(running)return running
    running=(async()=>{
      // Never try again after a claim. A provider could have billed us even
      // if the response or database finish failed.
      const token=await storage.claim(input.end)
      if(token===null)return {status:'already_claimed'}
      let result
      try {result=await advisor(report)}
      catch {return {status:'failed',stage:'ai_provider',code:'GROWTH_AI_PROVIDER_FAILED'}}
      const success=result?.source==='ai'
      if(!Array.isArray(result?.advice))
        return {status:'failed',stage:'ai_validation',code:'GROWTH_AI_INVALID_ADVICE'}
      // If provider failed, store the rule-based fallback for auditability.
      // An unexpected rules result is also terminal: do NOT retry the provider.
      try {
        const saved=await storage.finish(input.end,token,{
          status:success?'completed':'failed',advice:result.advice})
        return {status:saved.status,source:saved.source,advice_count:saved.advice_count}
      } catch {
        return {status:'failed',stage:'ai_storage',code:'GROWTH_AI_STORAGE_FAILED'}
      }
    })().finally(()=>{running=null})
    return running
  }
  return Object.freeze({run})
}

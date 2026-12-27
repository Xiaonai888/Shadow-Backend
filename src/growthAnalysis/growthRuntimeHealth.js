// Batch 26 — on-demand, bounded, read-only health inspection.
// Never mount this as a public endpoint or call it from a recurring timer.
// Caller must be a trusted backend operator with a service-role DB client.
import {cambodiaDay, shiftDay} from './growthConfig.js'
import {summarizeGrowthHealth} from './growthHealthSummary.js'

const CODES=new Set(['GROWTH_HEALTH_DB_FAILED','GROWTH_HEALTH_TIMEOUT','GROWTH_HEALTH_INVALID_RESPONSE'])

function healthError(code){return Object.assign(new Error(code),{code})}

async function readSnapshot(db,timeoutMs){
  const controller=new AbortController()
  let timeoutId
  try {
    // One service-role-only, SECURITY DEFINER RPC. The SQL returns no tokens,
    // user data, AI advice or credentials; no direct table SELECT is needed.
    const request=db.rpc('read_shadow_growth_runtime_health_v1')
    const query=typeof request?.abortSignal==='function'
      ? request.abortSignal(controller.signal) : request
    const timeout=new Promise((_,reject)=>{
      timeoutId=setTimeout(()=>{controller.abort();reject(healthError('GROWTH_HEALTH_TIMEOUT'))},timeoutMs)
    })
    const response=await Promise.race([Promise.resolve(query),timeout])
    if(!response || response.error) throw healthError('GROWTH_HEALTH_DB_FAILED')
    const data=response.data
    if(!data || typeof data!=='object'||Array.isArray(data) ||
       !['job_day','job_status','ai_day','ai_status'].every(key=>Object.hasOwn(data,key)))
      throw healthError('GROWTH_HEALTH_INVALID_RESPONSE')
    return data
  }catch(error){
    if(CODES.has(error?.code))throw error
    throw healthError('GROWTH_HEALTH_DB_FAILED')
  }finally{if(timeoutId)clearTimeout(timeoutId)}
}

export function createGrowthRuntimeHealth({integration,db,env=process.env,clock=Date.now,timeoutMs=5000}={}){
  if(!integration || typeof integration.status!=='function' || typeof db?.rpc!=='function')
    throw new TypeError('GROWTH_HEALTH_DEPENDENCIES_REQUIRED')
  if(!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)
    throw new RangeError('GROWTH_HEALTH_INVALID_TIMEOUT')
  return Object.freeze({
    async inspect(){
      const local=integration.status()
      const day=cambodiaDay(clock())
      const target=shiftDay(day,-1)
      const api_enabled=local?.api_enabled===true
      const job_enabled=local?.job_enabled===true
      const ai_enabled=env.SHADOW_GROWTH_AI_ENABLED==='true'
      const summary=summarizeGrowthHealth(local?.daily)
      if(!job_enabled)return Object.freeze({status:'disabled',day,target,api_enabled,job_enabled,
        ai_enabled:false,daily:'disabled',ai:'disabled',issues:[]})
      // One DB RPC with two internally bounded latest-row lookups.
      try{
        const row=await readSnapshot(db,timeoutMs)
        const ai=ai_enabled && row.ai_day===target && ['completed','failed','running'].includes(row.ai_status)
          ? row.ai_status : ai_enabled ? 'not_recorded' : 'disabled'
        const daily=row.job_day===day && ['observed','partial','failed','running'].includes(row.job_status)
          ? row.job_status : 'not_recorded'
        const issues=[...summary.issues]
        if(['failed','partial','running'].includes(daily))issues.push('daily_'+daily)
        if(['failed','running'].includes(ai))issues.push('ai_'+ai)
        const status=issues.length?'attention_required':daily==='observed'?'observed':'unverified'
        return Object.freeze({status,day,target,api_enabled,job_enabled,ai_enabled,
          daily,ai,issues:[...new Set(issues)].slice(0,8)})
      }catch(error){
        return Object.freeze({status:'unverified',day,target,api_enabled,job_enabled,
          ai_enabled,daily:'unverified',ai:'unverified',
          issues:[CODES.has(error?.code)?error.code:'GROWTH_HEALTH_DB_FAILED']})
      }
    },
  })
}

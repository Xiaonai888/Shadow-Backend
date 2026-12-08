import { createInfrastructureDiagnostics } from './diagnostics.service.js'
import { createInfrastructurePersistence } from './persistence.service.js'
import { notifyInfrastructureImportantAlert } from './importantAlerts.service.js'

// One owner process. No timer until explicitly started; no network on import.
export function createInfrastructureRuntime({ env=process.env, createService, now=Date.now,
  setTimer=setTimeout, clearTimer=clearTimeout, intervalMs=300000, startupDelayMs=20000 }={}) {
  let service=null, initializing=null, pending=null, timer=null, started=false, nextAt=null, lastError=null, generation=0
  const enabled=()=>env.SHADOW_INFRA_MONITOR_ENABLED === 'true'
  const scheduling=()=>enabled() && env.SHADOW_INFRA_SCHEDULER_ENABLED === 'true'
  async function getService() {
    if(service) return service
    if(!initializing) initializing=Promise.resolve().then(createService).then(value=>{service=value;return value}).finally(()=>{initializing=null})
    return initializing
  }
  function status() {
    return {enabled:enabled(), scheduler_enabled:scheduling(), scheduler_started:started,
      running:pending!==null, next_check_at:nextAt===null?null:new Date(nextAt).toISOString(), last_error:lastError,
      scope:'backend-network', interval_ms:intervalMs, external_monitor_connected:false}
  }
  function snapshot(){return {runtime:status(),report:service?.getLatest()??null}}
  async function run({force=false}={}) {
    if(!enabled()) return {ok:false,code:'INFRA_MONITOR_DISABLED',...snapshot()}
    if(pending) return structuredClone(await pending)
    pending=(async()=>{
      try {
  const s = await getService()
  const report = await s.run({ force: force === true })

  await notifyInfrastructureImportantAlert(report)

  lastError = null
  return { ok: true, report }
}
      catch {lastError='INFRA_DIAGNOSTICS_RUN_FAILED';return {ok:false,code:lastError,report:service?.getLatest()??null}}
    })()
    let result
    try {result=await pending} finally {pending=null}
    return structuredClone(result)
  }
  function schedule(delay, owner=generation){
    if(!started||!scheduling()||owner!==generation)return
    nextAt=now()+delay
    timer=setTimer(async()=>{
      timer=null;nextAt=null
      if(!started||!scheduling()||owner!==generation)return
      try{await run()}finally{if(started&&scheduling()&&owner===generation)schedule(intervalMs,owner)}
    },delay)
    timer?.unref?.()
  }
  function start(){if(started||!scheduling())return false;started=true;generation++;schedule(startupDelayMs);return true}
  function stop(){started=false;generation++;if(timer!==null)clearTimer(timer);timer=null;nextAt=null}
  return {start,stop,run,snapshot}
}

export const infrastructureRuntime=createInfrastructureRuntime({createService:async()=>{
  const {supabase}=await import('../../config/supabase.js')
  return createInfrastructureDiagnostics({persistence:createInfrastructurePersistence({client:supabase})})
}})
export const startInfrastructureMonitor=()=>infrastructureRuntime.start()

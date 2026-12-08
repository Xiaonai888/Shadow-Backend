import {securityReportCleanupWindow} from './securityReportRuntimePolicy.js'
// Bounded daily SQL cleanup, plus process-local export expiry. Existing SQL locks
// protect concurrent cleanup transactions, not exactly-once scheduling across restarts.
export function createSecurityReportMaintenanceRuntime({cleanup,exportJobs,canCleanup,policy,clock=Date.now,setTimer=setInterval,clearTimer=clearInterval}={}){
  if(typeof cleanup?.runOnce!=='function'||typeof exportJobs?.cleanupExpired!=='function'||typeof canCleanup!=='function'||!policy)throw new TypeError('Maintenance dependencies required')
  let started=false,timer=null,active=null,day=null,attempts=0,complete=false,retryAt=0,exportAt=0,lastCleanup=null,lastExportCleanup=null,errors=0
  async function run(){
    if(!started)return 'disabled'
    const now=clock(),slot=securityReportCleanupWindow(now,policy.cleanupMinute)
    if(day!==slot.localDay){day=slot.localDay;attempts=0;complete=false;retryAt=0}
    if(slot.due&&!complete&&attempts<policy.maxCleanupAttempts&&now>=retryAt){
      if(await canCleanup()===true&&started){
        attempts++;retryAt=now+policy.cleanupRetryMs
        try{const r=await cleanup.runOnce({signal:AbortSignal.timeout(25000)});lastCleanup={at:clock(),status:r.status};complete=r.status==='completed'}catch{errors++;lastCleanup={at:clock(),status:'failed'}}
      }else{retryAt=now+policy.cleanupRetryMs;lastCleanup={at:now,status:'deferred'}}
    }
    if(started&&clock()>=exportAt){
      exportAt=clock()+policy.exportCleanupIntervalMs
      try{const r=await exportJobs.cleanupExpired();lastExportCleanup={at:clock(),status:r.status,removed:r.removed??0,failed:r.failed??0}}catch{errors++;lastExportCleanup={at:clock(),status:'failed'}}
    }
    return 'checked'
  }
  function tick(){if(active)return active;active=Promise.resolve().then(run).catch(()=>{errors++;return 'error'}).finally(()=>{active=null});return active}
  function start(){if(started||active||policy.enabled!==true)return false;started=true;timer=setTimer(()=>{void tick()},policy.maintenanceIntervalMs);timer?.unref?.();void tick();return true}
  async function stop(){started=false;if(timer!==null)clearTimer(timer);timer=null;if(active)await active}
  return Object.freeze({start,stop,tick,snapshot:()=>({started,day,attempts,complete,lastCleanup,lastExportCleanup,errors})})
}

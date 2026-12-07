import {createSecurityReportRepository} from './securityReportRepository.js'
import {createSecurityReportQueue} from './securityReportQueue.js'
import {createSecurityEventRecorder} from './securityEventRecorder.js'
import {createSupervisorReportRecorder} from './securitySupervisorReportRecorder.js'
// Explicit wiring only. No imports of live guards, no timer or database call at import.
export function createSecurityReportRecordingRuntime({db,repository,subscribeSecurityEvents,getSecuritySupervisorSnapshot,canFlush=()=>true,clock=Date.now,intervalMs=30_000,capacity=100,batchSize=10}={}) {
  if(typeof canFlush!=='function'||!Number.isInteger(intervalMs)||intervalMs<5000||intervalMs>300000) throw new TypeError('Invalid recording interval')
  const queue=createSecurityReportQueue({repository:repository??createSecurityReportRepository(db),capacity,batchSize,clock})
  const events=createSecurityEventRecorder({subscribeSecurityEvents,queue})
  const supervisor=createSupervisorReportRecorder({getSecuritySupervisorSnapshot,queue,clock})
  let timer=null,started=false,deferred=0,errors=0,ticking=null
  function tick() {
    if(!started) return Promise.resolve(false)
    if(ticking) return ticking
    ticking=Promise.resolve().then(async()=>{
      if(!started) return false
      supervisor.recordDue()
      if(await canFlush()!==true){deferred++;return false}
      if(!started) return false
      await queue.flush();return true
    }).catch(()=>{errors++;return false}).finally(()=>{ticking=null})
    return ticking
  }
  function start() {
    if(started) return false
    events.start();started=true
    timer=setInterval(()=>{void tick()},intervalMs);timer.unref?.()
    void tick();return true
  }
  // Stop new work; any existing database request must settle before a clean restart.
  async function stop() {
    started=false;if(timer)clearInterval(timer);timer=null;events.stop()
    if(ticking) await ticking
    return queue.snapshot()
  }
  function snapshot(){return {started,deferred,errors,queue:queue.snapshot(),events:events.snapshot(),supervisor:supervisor.snapshot()}}
  return Object.freeze({start,stop,tick,snapshot})
}

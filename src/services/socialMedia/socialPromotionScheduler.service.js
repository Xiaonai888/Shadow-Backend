import { observeWorkerRuntime as observe } from '../workerRuntimeObservations.service.js'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const terminal=new Set(['queued','existing','invalid','disabled','stale_rule','invalid_slot','daily_limit','ineligible','duplicate','duplicate_caption','empty'])
const grace=15*60000
const measure=signal=>{observe('social_promotion',signal)}
export function createSocialPromotionScheduler({db,integration,enabled,clock=Date.now,onError=()=>{},setTimer=setTimeout,clearTimer=clearTimeout}={}){
  if(!db?.rpc||!integration?.plan||!integration?.runWorker||typeof enabled!=='function'||typeof clock!=='function'||typeof onError!=='function'||typeof setTimer!=='function'||typeof clearTimer!=='function')throw new TypeError('SOCIAL_SCHEDULER_DEPENDENCIES')
  let running=false,timer=null,started=false,wakePending=false
  let nextDelay=60000,generation=0
  const attempted=new Map()
  const report=stage=>{try{onError({code:`SOCIAL_SCHEDULER_${stage}_FAILED`})}catch{}}
  async function tick(){
    measure('tick')
    if(!enabled()){measure('disabled');return {state:'disabled'}}
    if(running){measure('busy');wakePending=true;return {state:'busy'}}
    running=true
    nextDelay=60000
    try{
      const now=clock()
      if(!Number.isFinite(now))throw new Error('SOCIAL_SCHEDULER_CLOCK_INVALID')
      for(const [key,item] of attempted)if(item.expires<now)attempted.delete(key)
      measure('poll')
      const {data,error}=await db.rpc('social_promotion_poll_v5',{p_skip:[...attempted.values()].map(({ruleId,slot})=>({ruleId,slot}))})
      if(error||!Array.isArray(data?.due)||data.due.length>12||typeof data.hasWork!=='boolean')throw new Error('SOCIAL_SCHEDULER_POLL_FAILED')
      measure(data.due.length===0&&!data.hasWork?'poll_empty':'poll_has_work')
      let planned=0,queued=false
      for(const item of data.due){
        if(planned>=3||!enabled()||!started&&generation!==0)break
        const r=item?.rule,stamp=Date.parse(item?.slot)
        if(!uuid.test(r?.id||'')||r.owner_type!=='admin'||r.owner_id!=='shadow'||r.enabled!==true||!Number.isFinite(stamp)||stamp%60000!==0||stamp>now||now-stamp>grace)continue
        const slot=new Date(stamp).toISOString(),key=`${r.id}:${slot}`
        if(attempted.has(key))continue
        planned++
        measure('plan_attempt')
        try{
          const result=await integration.plan({rule:r,slot})
          if(!terminal.has(result?.state))throw new Error('SOCIAL_SCHEDULER_PLAN_RESPONSE')
          if(attempted.size>=200)attempted.delete(attempted.keys().next().value)
          attempted.set(key,{ruleId:r.id,slot,expires:stamp+grace})
          if(result.state==='queued'||result.state==='existing'){queued=true;measure('plan_queued')}
        }catch{measure('plan_error');report('PLAN')}
      }
      let worker=null
      if(enabled()&&(queued||data.hasWork)&&(started||generation===0)){
        measure('worker_run')
        try{worker=await integration.runWorker()}catch{measure('worker_error');report('WORKER')}
      }
      if(data.due.length===0&&!data.hasWork)nextDelay=120000
      return {state:'ok',planned,worker}
    }catch{measure('poll_error');report('POLL');return {state:'failed'}}finally{
      try{if(enabled()&&(started||generation===0)&&typeof integration.runShared==='function'){
        measure('shared_run');await integration.runShared()
      }}catch{measure('shared_error');report('SHARED')}
      running=false
    }
  }
  function schedule(owner=generation,delay=nextDelay){
    if(!started||owner!==generation)return
    if(!enabled()){started=false;timer=null;return}
    if(timer!==null)clearTimer(timer)
    timer=setTimer(async()=>{
      if(!started||owner!==generation)return
      timer=null
      try{await tick()}finally{
        if(owner!==generation||!started)return
        const wake=wakePending;wakePending=false
        schedule(owner,wake?1000:nextDelay)
      }
    },delay)
    timer?.unref?.()
  }
  return {
    tick,
    start(){if(started||!enabled())return false;measure('start');started=true;wakePending=false;nextDelay=60000;schedule(++generation);return true},
    wake(){if(!started||!enabled())return false;measure('wake');if(running){wakePending=true;return true}schedule(generation,1000);return true},
    stop(){measure('stop');started=false;generation++;if(timer!==null)clearTimer(timer);timer=null;wakePending=false;attempted.clear()}
  }
}

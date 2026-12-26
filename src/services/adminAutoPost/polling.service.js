import {countAdminAutoPost as count,observeAdminAutoPostDelay} from './diagnostics.service.js'
// Bound idle polling while preserving immediate API wakeups and serial execution.
const IDLE_MS=30000, MAX_IDLE_MS=180000, ACTIVE_MS=1000
export function createAdminAutoPostPoller({tick,schedule=setTimeout,cancel=clearTimeout,onError=()=>{}}={}){
  if(![tick,schedule,cancel,onError].every(fn=>typeof fn==='function'))throw new TypeError('AAP_POLLER_DEPENDENCIES')
  let active=false,busy=false,timer=null,wakePending=false,idle=0,generation=0
  const clear=()=>{if(timer!==null){cancel(timer);timer=null}}
  function arm(delay){
    if(!active||busy)return
    clear()
    const epoch=generation
    timer=schedule(()=>{if(epoch!==generation)return;timer=null;return run()},delay)
    timer?.unref?.()
    observeAdminAutoPostDelay(delay)
  }
  async function run(){
    if(!active||busy)return
    busy=true
    count('poller.tick')
    const epoch=generation
    let more=false
    try{more=await tick()===true;count(more?'poller.tick.more':'poller.tick.no_more')}catch{count('poller.tick.error');try{onError('AAP_WORKER_FAILED')}catch{}}
    finally{
      busy=false
      if(active){
        if(epoch!==generation||wakePending){wakePending=false;idle=0;arm(0)}
        else if(more){idle=0;arm(ACTIVE_MS)}
        else{
  idle=Math.min(6,idle+1)
  arm(Math.min(MAX_IDLE_MS,IDLE_MS*idle))
}
      }
    }
  }
  return Object.freeze({
    start(){if(!active){count('poller.start');active=true;generation++;idle=0;wakePending=false;arm(0)}return true},
    stop(){if(active)count('poller.stop');active=false;generation++;wakePending=false;idle=0;clear()},
    wake(){if(!active){count('poller.wake.inactive');return false}idle=0;if(busy){count('poller.wake.busy');wakePending=true}else{count('poller.wake.idle');arm(0)}return true},
    isStarted:()=>active,
  })
}

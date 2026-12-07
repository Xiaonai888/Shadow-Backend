// Bound idle polling while preserving immediate API wakeups and serial execution.
const IDLE_MS=30000, MAX_IDLE_MS=60000, ACTIVE_MS=1000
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
  }
  async function run(){
    if(!active||busy)return
    busy=true
    const epoch=generation
    let more=false
    try{more=await tick()===true}catch{try{onError('AAP_WORKER_FAILED')}catch{}}
    finally{
      busy=false
      if(active){
        if(epoch!==generation||wakePending){wakePending=false;idle=0;arm(0)}
        else if(more){idle=0;arm(ACTIVE_MS)}
        else{idle=Math.min(2,idle+1);arm(Math.min(MAX_IDLE_MS,IDLE_MS*idle))}
      }
    }
  }
  return Object.freeze({
    start(){if(!active){active=true;generation++;idle=0;wakePending=false;arm(0)}return true},
    stop(){active=false;generation++;wakePending=false;idle=0;clear()},
    wake(){if(!active)return false;idle=0;if(busy)wakePending=true;else arm(0);return true},
    isStarted:()=>active,
  })
}

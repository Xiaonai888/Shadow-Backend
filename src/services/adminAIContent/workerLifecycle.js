// Explicit start only; no import-time timers. One in-flight tick across all jobs.
export function createWorkerLifecycle({runtime,env=process.env,timers={set:setTimeout,clear:clearTimeout},onError=()=>{}}={}){
 const jobs=[['ADMIN_AI_CONTENT_RESERVATION_WORKER_ENABLED','reservationTick'],['ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED','publishTick'],['ADMIN_AI_CONTENT_AUTO_GENERATION_WORKER_ENABLED','autoGenerationTick']];
 let active=false,handle=null,busy=false,epoch=0;
 const enabled=()=>env.ADMIN_AI_CONTENT_ENABLED==='true'&&jobs.some(([flag])=>env[flag]==='true');
 function schedule(e){if(!active||e!==epoch||!enabled())return;handle=timers.set(async()=>{handle=null;if(!active||e!==epoch||!enabled())return;if(!busy){busy=true;try{for(const [flag,method] of jobs){if(!active||e!==epoch||!enabled())break;if(env[flag]!=='true')continue;try{await runtime[method]()}catch{try{onError('AIC_WORKER_TICK_FAILED',method)}catch{}}}}finally{busy=false}}schedule(e)},60000);handle?.unref?.()}
 return Object.freeze({start(){if(active)return false;if(!enabled())return false;active=true;schedule(++epoch);return true},stop(){active=false;epoch++;if(handle!==null)timers.clear(handle);handle=null}});
}

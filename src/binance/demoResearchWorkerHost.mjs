import {createWorkerTick} from './workerTick.mjs';
import {workerEnabled,workerResult} from './demoWorkerPolicy.mjs';
const statuses=new Map([['RESEARCH_REPORT_READY',200],['DISABLED',200],['BUSY',409],['THROTTLED',429],['CLAIM_DENIED',409],['INVALID_TICK',400],['PREVIEW_UNAVAILABLE',503],['WORKER_FAILED',503],['PREVIEW_BLOCKED',503]]);
const allowed=new Set(['MARKET_DATA_VALID','STOPPED','INVALID_MARKET_DATA','INVALID_SCOPE','ACCESS_BLOCKED','RATE_LIMITED','UPSTREAM_UNAVAILABLE','HTTP_REJECTED','NETWORK_UNAVAILABLE']);
function summarize(runtime){
 try {
  const d=runtime.diagnostics?.();
  if(d?.status!=='DIAGNOSTICS_READY'||d.researchOnly!==true||d.executionAllowed!==false||!Array.isArray(d.items)||d.items.length>20)return undefined;
  const counts={};
  for(const item of d.items){if(!allowed.has(item?.status))return undefined;counts[item.status]=(counts[item.status]??0)+1;}
  return Object.freeze({observed:d.items.length,counts:Object.freeze(counts)});
 }catch{return undefined;}
}
export function createDemoResearchWorkerHost({runtime,env=process.env,clock=Date.now}={}){
 if(typeof runtime?.tick!=='function')throw Error('INVALID_RUNTIME');
 const auth=createWorkerTick({env,clock}); let busy=false;
 const reply=(status,code)=>({status:code,body:workerResult(status)});
 return async request=>{
  const gate=auth(request); if(gate.status!==200||gate.body.status!=='PREVIEW_ONLY')return gate;
  if(busy)return reply('BUSY',409); busy=true;
  try{
   if(!workerEnabled(env))return reply('DISABLED',200);
   const result=await runtime.tick(request.body.scheduledTime);
   if(!workerEnabled(env))return reply('DISABLED',200);
   if(result?.researchOnly!==true||result.executionAllowed!==false||!statuses.has(result.status))return reply('PREVIEW_BLOCKED',503);
   const response=reply(result.status,statuses.get(result.status));
   if(result.status==='RESEARCH_REPORT_READY'&&env.SHADOW_BINANCE_WORKER_DIAGNOSTICS==='true'){
    const diagnostics=summarize(runtime);
    if(!workerEnabled(env))return reply('DISABLED',200);
    if(diagnostics&&env.SHADOW_BINANCE_WORKER_DIAGNOSTICS==='true')return {...response,body:Object.freeze({...response.body,diagnostics})};
   }
   return response;
  }catch{return reply('WORKER_FAILED',503);}finally{busy=false;}
 };
}

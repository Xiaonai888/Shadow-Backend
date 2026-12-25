import {createWorkerTick} from './workerTick.mjs';
import {workerEnabled,workerResult} from './demoWorkerPolicy.mjs';
const statuses=new Map([['RESEARCH_REPORT_READY',200],['DISABLED',200],['BUSY',409],['THROTTLED',429],['CLAIM_DENIED',409],['INVALID_TICK',400],['PREVIEW_UNAVAILABLE',503],['WORKER_FAILED',503],['PREVIEW_BLOCKED',503]]);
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
   return reply(result.status,statuses.get(result.status));
  }catch{return reply('WORKER_FAILED',503);}finally{busy=false;}
 };
}

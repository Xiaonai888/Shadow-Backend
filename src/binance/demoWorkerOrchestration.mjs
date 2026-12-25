import {validWorkerTime,workerResult} from './demoWorkerPolicy.mjs';
export function createDemoWorkerOrchestration({claim,preview,enabled=()=>false,clock=Date.now}={}){
 if([claim,preview,enabled,clock].some(f=>typeof f!=='function'))throw Error('INVALID_WORKER');
 let busy=false,last=null;
 return Object.freeze({async tick(t){
 if(busy)return workerResult('BUSY');
 busy=true;
 try{
 if(enabled()!==true)return workerResult('DISABLED');
 const now=clock();if(!validWorkerTime(t,now))return workerResult('INVALID_TICK');
 if(last!==null&&now-last<300000)return workerResult('THROTTLED');
 last=now;
 if(await claim(t)!==true)return workerResult('CLAIM_DENIED');
 if(enabled()!==true)return workerResult('DISABLED');
 const result=await preview();
 if(enabled()!==true)return workerResult('DISABLED');
 return workerResult(result?.researchOnly===true&&result.executionAllowed===false?'PREVIEW_COMPLETE':'PREVIEW_BLOCKED');
 }catch{return workerResult('WORKER_FAILED');}finally{busy=false;}
 }});
}

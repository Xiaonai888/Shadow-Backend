import {createWorkerTick} from './workerTick.mjs';
import {workerEnabled,workerResult} from './demoWorkerPolicy.mjs';
export function createDemoAuthenticatedPreviewHost({runtime,env=process.env,clock=Date.now}={}){
 if(typeof runtime?.tick!=='function')throw Error('INVALID_RUNTIME');
 const authenticate=createWorkerTick({env,clock});
 let busy=false;
 return async request=>{
  const auth=authenticate(request);
  if(auth.status!==200||auth.body.status!=='PREVIEW_ONLY')return auth;
  if(busy)return {status:409,body:workerResult('BUSY')};
  busy=true;
  try{
   if(!workerEnabled(env))return {status:200,body:workerResult('DISABLED')};
   const result=await runtime.tick(request.body.scheduledTime);
   if(!workerEnabled(env))return {status:200,body:workerResult('DISABLED')};
   if(result?.researchOnly!==true||result.executionAllowed!==false)return {status:503,body:workerResult('PREVIEW_BLOCKED')};
   return {status:200,body:workerResult('PREVIEW_RETURNED')};
  }catch{return {status:503,body:workerResult('WORKER_FAILED')};}finally{busy=false;}
 };
}

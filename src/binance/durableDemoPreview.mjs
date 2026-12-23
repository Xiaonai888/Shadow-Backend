import {createDemoWorkerCoordinator} from './demoWorkerCoordinator.mjs';
// Preview only: durable cadence claim is not an execution lease.
export function createDurableDemoPreview({claim,preview,enabled=()=>false,clock=Date.now}){
 if(typeof claim!=='function'||typeof preview!=='function')throw Error('DEPENDENCIES_REQUIRED');
 let busy=false;
 const result=status=>({status,executionAllowed:false});
 const coordinator=createDemoWorkerCoordinator({enabled,clock,preview:async()=>{await preview();}});
 return Object.freeze({async tick(time){
  if(enabled()!==true)return result('DISABLED');
  if(busy)return result('BUSY');
  const now=clock();if(!Number.isSafeInteger(now)||!Number.isSafeInteger(time)||time<0||time<now-900000||time>now+60000)return result('INVALID_TICK');
  busy=true;
  try{if(await claim(time)!==true)return result('THROTTLED');if(enabled()!==true)return result('DISABLED');return await coordinator.tick(time);}
  catch{return result('CLAIM_UNAVAILABLE');}finally{busy=false;}
 }});
}

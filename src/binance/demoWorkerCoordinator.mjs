// Internal preview coordinator. No HTTP mount or scheduler in this batch.
export function createDemoWorkerCoordinator({enabled=()=>false,preview,clock=Date.now}={}) {
 if(typeof preview!=='function') throw Error('PREVIEW_REQUIRED');
 let busy=false,last=-Infinity,slot=-Infinity;
 const result=status=>({status,executionAllowed:false});
 return Object.freeze({async tick(scheduledTime){
  if(enabled()!==true)return result('DISABLED');
  const now=clock();
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(scheduledTime)||scheduledTime>now+60000||scheduledTime<now-900000)return result('INVALID_TICK');
  const next=Math.floor(scheduledTime/300000);
  if(busy)return result('BUSY');
  if(next<=slot||now-last<300000)return result('THROTTLED');
  busy=true;slot=next;last=now;
  try{if(enabled()!==true)return result('DISABLED');await preview();return result('PREVIEW_COMPLETE');}
  catch{return result('PREVIEW_FAILED');}finally{busy=false;}
 }});
}

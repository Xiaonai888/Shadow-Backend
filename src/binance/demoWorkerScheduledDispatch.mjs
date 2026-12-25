import {scheduledSlot,workerScheduleEnabled} from './demoWorkerSchedulePolicy.mjs';
export function createDemoWorkerScheduledDispatch({host,env=process.env,clock=Date.now}={}){
 if(typeof host!=='function'||typeof clock!=='function')throw Error('INVALID_DISPATCH');
 let last=-1,busy=false;
 return async()=>{
  if(!workerScheduleEnabled(env))return 'DISABLED';
  if(busy)return 'BUSY';
  busy=true;
  try{
   const slot=scheduledSlot(clock());
   if(slot<=last)return 'ALREADY_ATTEMPTED';
   const secret=env.SHADOW_BINANCE_WORKER_SECRET;
   if(typeof secret!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(secret)||Buffer.from(secret,'base64').toString('base64')!==secret)return 'NOT_CONFIGURED';
   last=slot;
   const result=await host({method:'POST',authorization:`Bearer ${secret}`,body:{mode:'SPOT_DEMO',scheduledTime:slot}});
   if(!workerScheduleEnabled(env))return 'DISABLED';
   if(result?.body?.executionAllowed!==false)return 'BLOCKED';
   return result.status===200&&result.body.status==='RESEARCH_REPORT_READY'?'COMPLETE':'NOT_COMPLETED';
  }catch{return 'FAILED';}finally{busy=false;}
 };
}

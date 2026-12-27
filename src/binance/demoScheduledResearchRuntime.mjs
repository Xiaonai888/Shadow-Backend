import {createDemoWorkerScheduledDispatch} from './demoWorkerScheduledDispatch.mjs';
import {createDemoWorkerScheduleLifecycle} from './demoWorkerScheduleLifecycle.mjs';
import {workerScheduleEnabled} from './demoWorkerSchedulePolicy.mjs';

// Existing single-timer research scheduler. Preserve the primary result in BOTH
// status() and the underlying lifecycle diagnostic/failure accounting.
export function createDemoScheduledResearchRuntime({host,env=process.env,clock=Date.now,setTimer,clearTimer}={}){
 const dispatch=createDemoWorkerScheduledDispatch({host,env,clock});
 let lastStatus='NOT_STARTED';
 const lifecycle=createDemoWorkerScheduleLifecycle({
  setTimer,clearTimer,
  dispatch:async()=>{
   lastStatus=await dispatch();
   return lastStatus; // REQUIRED: formerly undefined => INVALID_DISPATCH_RESULT.
  }
 });
 return Object.freeze({
  start(){return workerScheduleEnabled(env)&&lifecycle.start();},
  stop(){return lifecycle.stop();},
  diagnostics(){return lifecycle.diagnostics();},
  status(){return Object.freeze({...lifecycle.status(),enabled:workerScheduleEnabled(env),lastStatus,mode:'SPOT_DEMO'});}
 });
}

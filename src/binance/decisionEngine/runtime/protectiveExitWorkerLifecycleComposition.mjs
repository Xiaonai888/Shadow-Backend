/**
 * STAGING ONLY: compose the EXISTING research schedule and service lifecycle
 * with an optional read-only protective worker hook. This is an alternative
 * construction of one existing worker, NEVER an additional scheduler.
 * Not imported from server.js or a worker entrypoint by this batch.
 */
import {createDemoWorkerScheduleLifecycle} from '../../demoWorkerScheduleLifecycle.mjs';
import {createDemoWorkerServiceLifecycle} from '../../demoWorkerServiceLifecycle.mjs';
import {scheduledSlot} from '../../demoWorkerSchedulePolicy.mjs';
import {createProtectiveExitWorkerDispatchBridge} from './protectiveExitWorkerDispatchBridge.mjs';

const deny = status => Object.freeze({status,researchOnly:true,executionAllowed:false,
  submitAllowed:false,reservationAllowed:false,releaseAllowed:false,retryAllowed:false});

export function createProtectiveExitWorkerLifecycleComposition({
  dispatch, hook, enabled=()=>false, isolatedStaging=()=>false,
  clock=Date.now, setTimer=setInterval, clearTimer=clearInterval,
  signals=process, onFailure=()=>{}
}={}) {
  if(typeof dispatch!=='function'||typeof clock!=='function'||
     typeof enabled!=='function'||typeof isolatedStaging!=='function'||
     typeof setTimer!=='function'||typeof clearTimer!=='function'||
     typeof onFailure!=='function'||typeof hook?.observe!=='function'||
     typeof hook?.revoke!=='function'||typeof hook?.drain!=='function'||
     typeof hook?.diagnostics!=='function'||typeof signals?.on!=='function'||
     typeof signals?.removeListener!=='function')
    throw Error('INVALID_PROTECTIVE_WORKER_COMPOSITION');

  const bridge=createProtectiveExitWorkerDispatchBridge({dispatch,hook,enabled,isolatedStaging});
  const allowed=()=>{try{return enabled()===true&&isolatedStaging()===true;}catch{return false;}};
  let revoked=false, closeStarted=false;
  const schedule=createDemoWorkerScheduleLifecycle({
    // The underlying existing scheduler has dispatch() with no arguments.
    // Source the time on the trusted server, never from a request or job body.
    dispatch:()=> {
      if(revoked||!allowed())return 'DISABLED';
      let slot;
      try{slot=scheduledSlot(clock());}catch{return 'BLOCKED';}
      return bridge.run(slot);
    }, setTimer,clearTimer,onFailure
  });
  const startup={
    start(){return !revoked&&!closeStarted&&allowed()&&schedule.start();},
    revoke(){revoked=true;bridge.revoke();},
    async close(){closeStarted=true;await schedule.stop();await bridge.close();},
    status(){return Object.freeze({...schedule.status(),stopped:revoked||closeStarted,
      researchOnly:true,executionAllowed:false});}
  };
  const service=createDemoWorkerServiceLifecycle({startup,signals,onFailure});
  return Object.freeze({
    start:()=>service.start(),
    close:()=>service.close(),
    status:()=>service.status(),
    diagnostics:()=>Object.freeze({
      schedule:schedule.diagnostics(),
      protective:bridge.diagnostics(),
      hook:hook.diagnostics(),
      stopped:revoked||closeStarted,researchOnly:true,executionAllowed:false
    }),
    // There is deliberately no restart, submit, reserve, or emergency exit API.
    contract:()=>deny('STAGING_RESEARCH_ONLY')
  });
}

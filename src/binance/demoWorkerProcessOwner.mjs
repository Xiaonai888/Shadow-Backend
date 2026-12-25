import {workerScheduleEnabled} from './demoWorkerSchedulePolicy.mjs';
// One explicit owner per process. Never start on import. Stop is terminal.
export function createDemoWorkerProcessOwner({runtime,env=process.env}={}) {
 if(!['start','close','status','revokePolicy'].every(k=>typeof runtime?.[k]==='function')) throw Error('INVALID_WORKER_RUNTIME');
 let state='IDLE', closing;
 return Object.freeze({
  start(){if(state!=='IDLE'||!workerScheduleEnabled(env))return false;
   try{if(runtime.start()!==true)return false;state='RUNNING';return true;}catch{state='FAILED';return false;}},
  revoke(){runtime.revokePolicy();},
  close(){if(!closing){state='CLOSING';closing=Promise.resolve().then(()=>runtime.close()).then(()=>{state='CLOSED';},()=>{state='FAILED';throw Error('WORKER_CLOSE_FAILED');});try{runtime.revokePolicy();}catch{/* close still drains */}}return closing;},
  status(){return Object.freeze({state,enabled:workerScheduleEnabled(env),researchOnly:true,executionAllowed:false});}
 });
}

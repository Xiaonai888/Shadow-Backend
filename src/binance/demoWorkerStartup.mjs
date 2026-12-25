import {readDemoWorkerStartupConfig} from './demoWorkerStartupConfig.mjs';
// One instance per dedicated process. No automatic start or signal listeners.
export function createDemoWorkerStartup({assemble,env=process.env}={}){
 if(typeof assemble!=='function')throw Error('ASSEMBLY_REQUIRED');
 let owner=null,state='IDLE',closing;
 return Object.freeze({
  async start(){if(state!=='IDLE')return false;state='STARTING';try{const config=readDemoWorkerStartupConfig(env);if(!config.enabled){state='DISABLED';return false;}owner=assemble(config);if(!['start','close','revoke'].every(k=>typeof owner?.[k]==='function'))throw Error('INVALID_OWNER');if(owner.start()!==true)throw Error('START_DENIED');state='RUNNING';return true;}catch{state='FAILED';if(owner&&typeof owner.close==='function')await owner.close();return false;}},
  revoke(){owner?.revoke();},
  close(){if(!closing){state='CLOSING';closing=Promise.resolve().then(()=>owner?.close()).then(()=>{state='CLOSED';},()=>{state='FAILED';throw Error('CLOSE_FAILED');});}return closing;},
  status(){return Object.freeze({state,researchOnly:true,executionAllowed:false});}
 });
}

import {EventEmitter} from 'node:events';
import {createDemoWorkerStartup} from './demoWorkerStartup.mjs';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';
import {createDemoWorkerServiceLifecycle} from './demoWorkerServiceLifecycle.mjs';
import {launchDemoDatabaseWorker} from './demoDatabaseWorkerLauncher.mjs';
import {readDemoWorkerStartupConfig} from './demoWorkerStartupConfig.mjs';
export function fixture({startResult=true,closeError=false}={}){
 const env={...Object.fromEntries(['WORKER','DEMO','SCHEDULE','PROCESS_OWNER'].map(k=>['SHADOW_BINANCE_'+k+'_ENABLED','true'])),SHADOW_BINANCE_RESEARCH_ACCOUNT_ID:'11111111-1111-4111-8111-111111111111',SHADOW_BINANCE_WORKER_SECRET:Buffer.alloc(32,7).toString('base64')};
 const calls=[],signals=new EventEmitter();
 const runtime={start(){calls.push('start');return startResult;},status(){return {};},revokePolicy(){calls.push('revoke');},async close(){calls.push('close');if(closeError)throw Error('MOCK_FAILURE');}};
 const startup=createDemoWorkerStartup({env,assemble:()=>createDemoWorkerProcessOwner({runtime,env})});
 const service=createDemoWorkerServiceLifecycle({startup,signals,onFailure:code=>calls.push(code)});
 return {calls,signals,service,launch:()=>launchDemoDatabaseWorker({env,signals,readConfig:readDemoWorkerStartupConfig,load:async()=>service})};
}

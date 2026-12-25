import {createDemoPolicyRefreshTick} from './demoPolicyRefreshTick.mjs';
import {createDemoScheduledResearchRuntime} from './demoScheduledResearchRuntime.mjs';
import {createWorkerTick} from './workerTick.mjs';
import {workerEnabled} from './demoWorkerPolicy.mjs';
export function createDemoRefreshScheduledRuntime({runtime,env=process.env,clock=Date.now,setTimer,clearTimer}={}){
 const tick=createDemoPolicyRefreshTick({runtime,authenticate:createWorkerTick({env,clock}),enabled:()=>workerEnabled(env)});
 const scheduler=createDemoScheduledResearchRuntime({host:tick.handle,env,clock,setTimer,clearTimer});
 let closed=false,closing;
 return Object.freeze({host:tick.handle,start(){return !closed&&scheduler.start();},stop(){return scheduler.stop();},status:scheduler.status,close(){if(!closing){closed=true;closing=Promise.all([tick.close(),scheduler.stop()]).then(()=>undefined);}return closing;}});
}

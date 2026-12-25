import {INTERVAL_MS} from './demoWorkerSchedulePolicy.mjs';
export function createDemoWorkerScheduleLifecycle({dispatch,setTimer=setInterval,clearTimer=clearInterval}={}){
 if(typeof dispatch!=='function')throw Error('INVALID_DISPATCH');
 let timer=null,pending=null,generation=0;
 return Object.freeze({
 start(){if(timer!==null||pending!==null)return false;const current=++generation;
 timer=setTimer(()=>{if(current!==generation||pending!==null)return;
 pending=Promise.resolve().then(()=>current===generation?dispatch():undefined).catch(()=>{}).finally(()=>{pending=null;});},INTERVAL_MS);timer?.unref?.();return true;},
 async stop(){++generation;if(timer!==null){clearTimer(timer);timer=null;}await pending;},
 status(){return Object.freeze({running:timer!==null,inFlight:pending!==null,executionAllowed:false});}
 });
}

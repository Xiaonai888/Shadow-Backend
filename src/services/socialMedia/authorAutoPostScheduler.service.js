import {authorAutoPostSchedulerEnabled,authorAutoPostNextScan} from './authorAutoPostSchedulePolicy.service.js'
export function createAuthorAutoPostScheduler({store,env=process.env,admit,onError=()=>{},onQueued=()=>{},clock=Date.now}={}){
 if(![store?.scan,admit,onError,onQueued,clock].every(f=>typeof f==='function'))throw new TypeError('AUTHOR_AUTO_POST_SCHEDULER_DEPENDENCIES')
 let running=false,turn=0
 const modes=['update','promotion'],due={update:0,promotion:0},failures={update:0,promotion:0}
 return {async run(){
  if(!authorAutoPostSchedulerEnabled(env))return {state:'disabled'}
  if(running)return {state:'busy'}
  if(!admit()?.allowed)return {state:'memory_busy'}
  const now=clock()
  if(!Number.isFinite(now))throw new Error('AUTHOR_AUTO_POST_SCHEDULER_CLOCK_INVALID')
  const mode=[modes[turn],modes[1-turn]].find(m=>due[m]<=now)
  if(!mode)return {state:'idle'}
  running=true;turn=1-modes.indexOf(mode)
  try{
   const result=await store.scan(mode)
   failures[mode]=0;due[mode]=clock()+authorAutoPostNextScan(result)
   if(result.state==='ok'&&result.queued>0)try{onQueued(result.queued)}catch{}
   return {...result,mode}
  }catch{
   failures[mode]=Math.min(4,failures[mode]+1);due[mode]=clock()+authorAutoPostNextScan(null,failures[mode])
   try{onError({code:'AUTHOR_AUTO_POST_SCHEDULER_SCAN_FAILED',mode})}catch{}
   return {state:'error',mode}
  }finally{running=false}
 }}
}

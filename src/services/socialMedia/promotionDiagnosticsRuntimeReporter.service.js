// Runtime-wide observations are not attributed to a specific Update Today job.
export function createRuntimeDiagnosticsReporter(runtime){
 return function report(value){
  try{
   if(!runtime.active())return false;
   const code=typeof value==='string'&&/^SOCIAL_[A-Z0-9_]{1,90}$/.test(value)?value:'SOCIAL_RUNTIME_UNKNOWN';
   const status=code==='SOCIAL_RUNTIME_READY'?'success':code.endsWith('_DISABLED')?'disabled':'failed';
   return runtime.record({source:'update_today',stage:code.startsWith('SOCIAL_SCHEDULER_')?'shared_unattributed_scheduler':'shared_unattributed_runtime',status,code,reason:code,file:'runtime.service.js',function:'report'});
  }catch{return false;}
 };
}

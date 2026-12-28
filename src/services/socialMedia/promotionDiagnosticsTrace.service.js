const statuses=new Set(['success','failed','skipped','disabled','unknown']);
export function createPromotionDiagnosticsTrace(runtime,job){
 const eligible=job?.kind==='update' && typeof job.id==='string';
 return function trace(stage,status,code,reason,location={}){
  try{if(!eligible||!runtime.active()||!statuses.has(status))return false;
   return runtime.record({source:'update_today',stage,status,code,reason,file:location.file,function:location.function,jobId:job.id,traceId:job.id,language:job.language,destinationId:location.destinationId,destinationDependent:location.destinationDependent,languageDependent:location.languageDependent});
  }catch{return false;}
 };
}

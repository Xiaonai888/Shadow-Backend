export function createJobLeaseRunner({claim,finish,run,token}) {
 return async function execute(day) {
  const id=token();
  if(await claim(day,id)!==true) return {ok:false,skipped:true,reason:'JOB_ALREADY_CLAIMED'};
  const result=await run();
  if(result?.ok!==true || result.disabled || result.busy) return result;
  if(await finish(day,id,result)!==true) return {...result,ok:false,reason:'LEASE_LOST'};
  return result;
 };
}

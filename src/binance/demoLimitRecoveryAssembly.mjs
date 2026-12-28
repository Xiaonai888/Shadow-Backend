import {createDemoLimitRecoveryHandoff} from './demoLimitRecoveryHandoff.mjs';
import {createDemoLimitRecoveryReadback} from './demoLimitRecoveryReadback.mjs';
// Explicit composition only. Never schedules or retries exchange submission.
export function createDemoLimitRecoveryAssembly({client,accountId,dispatch,recovery,enabled=()=>false}={}){
 if(typeof accountId!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(accountId)||typeof enabled!=='function')throw Error('INVALID_SCOPE');
 const read=createDemoLimitRecoveryReadback(client);
 const handoff=createDemoLimitRecoveryHandoff({dispatch,recovery,enabled});
 return Object.freeze({async run(id){
  const result=await handoff.run(id);
  if(result.orderId!==id||result.executionAllowed!==false)return result;
  try{if(enabled()!==true)return result;}catch{return result;}
  const reservationState=await read({accountId,id});
  return Object.freeze({...result,reservationState,executionAllowed:false});
 }});
}

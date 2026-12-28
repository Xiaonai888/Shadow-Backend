import {createDemoLimitDispatchAuthorization} from './demoLimitDispatchAuthorization.mjs';
import {createLimitTestnetSubmit} from './demoLimitTestnetSubmit.mjs';
import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
import {createOrderRecoveryStore} from './orderRecoveryStore.mjs';
import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';

// Internal testnet-only dispatch of an existing protected LIMIT reservation.
// Never creates reservations, retries POST, releases claims or schedules work.
export function createDemoLimitDispatchRuntime({client,accountId,draftFor,readback,activeAccount,riskChecks,credentialsFor,enabled=()=>false,fetcher=fetch,clock=Date.now}={}){
 if(typeof activeAccount?.current!=='function'||typeof riskChecks?.beforeSubmission!=='function'||typeof credentialsFor!=='function'||typeof enabled!=='function')throw Error('INVALID_RUNTIME');
 const account=accountId.toLowerCase();
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 const recovery=createOrderRecoveryStore(client);
 const authorize=createDemoLimitDispatchAuthorization({client,accountId:account,draftFor,readback,enabled:active});
 let current=null,busy=false,held=false;
 const result=(status,orderId)=>Object.freeze({status,executionAllowed:false,...(orderId?{orderId}:{})});
 const check=async()=>active()&&(await activeAccount.current())?.id===account&&active()&&await riskChecks.beforeSubmission(current)===true&&active();
 const submit=createLimitTestnetSubmit({accountId:account,fetcher,clock,enabled:active,authorizationFor:async wire=>{
  if(!await check())return null;
  const auth=await authorize(wire);
  return auth.dispatchAuthorized===true&&await check()?auth:null;
 }});
 return Object.freeze({async run(id){
  if(!active())return result('DISABLED');
  if(busy)return result('BUSY');
  if(held)return result('RECONCILIATION_REQUIRED');
  busy=true;
  try{
   if(typeof id!=='string'||!/^shd_[0-9a-f]{32}$/.test(id))return result('INVALID_SCOPE');
   const draft=Object.freeze(structuredClone(await draftFor(id)));
   const normalized=normalizeStagingTimeoutDraft(draft,account);
   if(normalized.id!==id)return result('INVALID_SCOPE');
   current=Object.freeze({...normalized,side:'BUY'});
   if(!await check())return result('RISK_BLOCKED');
   const credentials=await credentialsFor(account);
   if(!await check())return result('RISK_BLOCKED');
   held=true;
   let status='RECONCILIATION_REQUIRED';
   try{if((await submit(buildLimitWireContract(draft),credentials))?.status==='ACKNOWLEDGED')status='ACKNOWLEDGED';}catch{}
   try{if(await recovery.markUnknown(id)!==true)status='RECONCILIATION_REQUIRED';}catch{status='RECONCILIATION_REQUIRED';}
   return result(status,id);
  }catch{return result(held?'RECONCILIATION_REQUIRED':'PREFLIGHT_UNAVAILABLE');}
  finally{current=null;busy=false;}
 }});
}

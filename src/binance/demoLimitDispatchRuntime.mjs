import {createDemoLimitDispatchAuthorization} from './demoLimitDispatchAuthorization.mjs';
import {createLimitTestnetSubmit} from './demoLimitTestnetSubmit.mjs';
import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
import {createOrderRecoveryStore} from './orderRecoveryStore.mjs';
import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';
import {createDemoLimitDispatchPendingGuard} from './demoLimitDispatchPendingGuard.mjs';

// Internal testnet-only dispatch of an existing protected LIMIT reservation.
// Never creates reservations, retries POST, releases claims or schedules work.
export function createDemoLimitDispatchRuntime({client,accountId,draftFor,readback,activeAccount,riskChecks,credentialsFor,enabled=()=>false,fetcher=fetch,clock=Date.now,recoveryStore}={}){
 if(typeof client?.schema!=='function'||typeof accountId!=='string'||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accountId)||
    typeof draftFor!=='function'||typeof readback!=='function'||
    typeof activeAccount?.current!=='function'||typeof riskChecks?.beforeSubmission!=='function'||
    typeof credentialsFor!=='function'||typeof enabled!=='function'||
    (recoveryStore!==undefined&&(typeof recoveryStore?.pending!=='function'||
      typeof recoveryStore?.markUnknown!=='function')))throw Error('INVALID_RUNTIME');
 const account=accountId.toLowerCase();
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 const recovery=recoveryStore??createOrderRecoveryStore(client);
 const pendingGuard=createDemoLimitDispatchPendingGuard({store:recovery,enabled:active});
 let current=null,boundDraft=null,busy=false,held=false;
 const result=(status,orderId)=>Object.freeze({status,executionAllowed:false,...(orderId?{orderId}:{})});
 const check=async()=>{
  try{return active()&&(await activeAccount.current())?.id?.toLowerCase()===account&&
    active()&&current!==null&&await riskChecks.beforeSubmission(current)===true&&active();}
  catch{return false;}
 };
 // Bind ONE immutable draft throughout the one-shot invocation. Fetching it
 // again during authorization could silently switch geometry or protection.
 const boundDraftFor=async id=>{
  if(!boundDraft||current?.id!==id||boundDraft.id!==id||!active())
   throw Error('DRAFT_NOT_BOUND');
  return boundDraft;
 };
 const authorize=createDemoLimitDispatchAuthorization({client,accountId:account,
  draftFor:boundDraftFor,readback,enabled:active,beforeClaim:async draft=>{
   if(current===null||draft.id!==current.id||
      draft.accountId?.toLowerCase()!==account||!await check())return false;
   // The global unresolved reservation can change while credentials/readback
   // are in flight. Re-read it BEFORE the irreversible one-shot SQL claim.
   if((await pendingGuard.inspect(current)).status!=='PENDING_MATCH_ONLY')return false;
   return await check();
  }});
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
   boundDraft=draft;
   const pending=await pendingGuard.inspect(current);
   if(pending.status!=='PENDING_MATCH_ONLY')return result(
    pending.status==='DISABLED'?'DISABLED':'RECOVERY_REQUIRED');
   if(!await check())return result('RISK_BLOCKED');
   const credentials=await credentialsFor(account);
   if(!await check())return result('RISK_BLOCKED');
   held=true;
   let status='RECONCILIATION_REQUIRED';
   try{if((await submit(buildLimitWireContract(draft),credentials))?.status==='ACKNOWLEDGED')status='ACKNOWLEDGED';}catch{}
   try{if(await recovery.markUnknown(id)!==true)status='RECONCILIATION_REQUIRED';}catch{status='RECONCILIATION_REQUIRED';}
   return result(status,id);
  }catch{return result(held?'RECONCILIATION_REQUIRED':'PREFLIGHT_UNAVAILABLE');}
  finally{current=null;boundDraft=null;busy=false;}
 }});
}

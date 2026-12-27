// Explicit staging lifecycle. No exchange submission, timers or automatic retry.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const id=/^shd_[a-f0-9]{32}$/;
const symbol=/^[A-Z0-9]{2,16}USDT$/;
const result=status=>Object.freeze({status,executionAllowed:false,submitAllowed:false,retryAllowed:false});
const audited=new Set(['CLOSED_HISTORY_RECORDED','PARTIAL_HISTORY_RECORDED_REARM_REVIEW_REQUIRED']);
export function createProtectiveExitRuntimeCoordinator({staging,handoff,history,enabled=()=>false}={}) {
 if(typeof staging?.run!=='function'||typeof handoff?.run!=='function'||typeof history?.inspect!=='function'||typeof enabled!=='function')throw Error('INVALID_DEPENDENCIES');
 let busy=false,held=false;
 const active=()=>{try{return enabled()===true}catch{return false}};
 async function run(input,recovery){
  if(!active())return result('DISABLED');
  if(busy)return result('BUSY');
  if(held)return result('MANUAL_REVIEW_REQUIRED');
  const {accountId,entryReservationId,exitReservationId,symbol:s,decisionId}=input??{};
  if(typeof accountId!=='string'||!uuid.test(accountId)||typeof entryReservationId!=='string'||!id.test(entryReservationId)||typeof s!=='string'||!symbol.test(s))return result('INVALID_SCOPE');
  if(recovery?(typeof exitReservationId!=='string'||!id.test(exitReservationId)||exitReservationId===entryReservationId):(typeof decisionId!=='string'||! /^[\w-]{1,100}$/.test(decisionId)))return result('INVALID_SCOPE');
  const scope=Object.freeze({accountId:accountId.toLowerCase(),entryReservationId,symbol:s,...(recovery?{exitReservationId}:{decisionId})});
  busy=true;
  try{
   if(!active())return result('DISABLED');
   held=true; // A possible reservation or recovery mutation is never auto-retried.
   const r=await (recovery?handoff:staging).run(scope);
   if(!active()||r?.executionAllowed!==false)return result('MANUAL_REVIEW_REQUIRED');
   if(!recovery)return result(r.status==='EXIT_RESERVED_VERIFIED_HELD'?'RESERVATION_HELD':'MANUAL_REVIEW_REQUIRED');
   if(r.status!=='ATOMIC_CONTINUATION_REPORTED_AUDIT_REQUIRED')return result('MANUAL_REVIEW_REQUIRED');
   const a=await history.inspect(scope);
   // `executionAllowed:false` by itself proves nothing about accounting.
   // Accept only a recognized, completed, non-executable history audit.
   const verified=audited.has(a?.status)&&a.executionAllowed===false&&
     a.releaseAllowed===false&&a.rearmAllowed===false;
   return result(active()&&verified?'RECOVERY_AUDIT_RETURNED_MANUAL_REVIEW':'MANUAL_REVIEW_REQUIRED');
  }catch{return result('MANUAL_REVIEW_REQUIRED')}finally{busy=false}
 }
 return Object.freeze({stage:input=>run(input,false),recover:input=>run(input,true)});
}

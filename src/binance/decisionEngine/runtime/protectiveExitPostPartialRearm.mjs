import {normalizePostPartialScope,postPartialHold} from './protectiveExitPostPartialEvidence.mjs';
import {createProtectiveExitPostPartialReadback} from './protectiveExitPostPartialReadback.mjs';

/** Manual maintenance only after an audited partial SELL. No timer, worker,
 * exchange POST, retry, or automatic activation. SQL 114 is the final locked
 * authority and must re-check the latest position and pending reservations.
 */
export function createProtectiveExitPostPartialRearm({client,readback,
 enabled=()=>false,isolatedStaging=()=>false,approved=async()=>false}={}){
 if(typeof client?.schema!=='function'||typeof enabled!=='function'||
    typeof isolatedStaging!=='function'||typeof approved!=='function'||
    (readback!==undefined&&typeof readback?.inspect!=='function'))
  throw Error('INVALID_PARTIAL_REARM_DEPENDENCIES');
 const reader=readback??createProtectiveExitPostPartialReadback(client);
 const gate=()=>{try{return enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 let busy=false,attempted=false;
 return Object.freeze({async run(input={}){
  const scope=normalizePostPartialScope(input);
  if(!scope)return postPartialHold('INVALID_SCOPE');
  if(!gate())return postPartialHold('DISABLED');
  if(busy)return postPartialHold('BUSY');
  if(attempted)return postPartialHold('MANUAL_RECONCILIATION_REQUIRED');
  busy=true;
  try{
   const first=await reader.inspect(scope);
   if(!gate())return postPartialHold('DISABLED');
   if(first?.status!=='PARTIAL_EXIT_REARM_REVIEW_READY'||
      first.executionAllowed!==false||first.rearmAllowed!==false||
      typeof first.revisionKey!=='string')return postPartialHold('EVIDENCE_REJECTED');
   if(await approved(scope,first)!==true||!gate())return postPartialHold('APPROVAL_REQUIRED');
   // Approval may be slow: independent second database review before RPC.
   const second=await reader.inspect(scope);
   if(!gate()||second?.status!=='PARTIAL_EXIT_REARM_REVIEW_READY'||
      second.executionAllowed!==false||second.rearmAllowed!==false||
      second.revisionKey!==first.revisionKey)return postPartialHold('EVIDENCE_CHANGED');
   attempted=true; // Unknown SQL response is never automatically replayed.
   const {data,error}=await client.schema('public').rpc('binance_bot_arm_protective_revision',{
    p_account:scope.accountId,p_entry:scope.entryReservationId});
   if(error||data!==true)return postPartialHold('REARM_RECONCILIATION_REQUIRED');
   return postPartialHold('REARM_REPORTED_AUDIT_REQUIRED');
  }catch{return postPartialHold(attempted?'REARM_RECONCILIATION_REQUIRED':'REVIEW_UNAVAILABLE');}
  finally{busy=false;}
 }});
}

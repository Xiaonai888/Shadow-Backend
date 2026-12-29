import {normalizePostPartialScope,postPartialHold} from './protectiveExitPostPartialEvidence.mjs';
import {createProtectiveExitPostPartialReadback} from './protectiveExitPostPartialReadback.mjs';
import {bindPostPartialRearmProof} from './protectiveExitRevisionBoundProof.mjs';

// Isolated, explicit operator maintenance boundary, NOT a worker or scheduler.
// SQL 114's legacy RPC has no expected revision parameters and MUST NOT be
// used here. The revision-bound SQL RPC is deliberately absent until a later,
// independently reviewed SQL migration. Default gate stays closed.
const deny=status=>postPartialHold(status);
export function createProtectiveExitRevisionBoundRearm({client,reader,
 enabled=()=>false,isolatedStaging=()=>false,approved=async()=>false,
 revisionRpcReady=()=>false}={}){
 if(typeof client?.schema!=='function'||
   (reader!==undefined&&typeof reader?.inspect!=='function')||
   [enabled,isolatedStaging,approved,revisionRpcReady].some(x=>typeof x!=='function'))
  throw Error('INVALID_REVISION_BOUND_DEPENDENCIES');
 const readback=reader??createProtectiveExitPostPartialReadback(client);
 const gated=()=>{try{return enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 const ready=()=>{try{return revisionRpcReady()===true;}catch{return false;}};
 let busy=false,attempted=false;
 return Object.freeze({async run(input={}){
  const scope=normalizePostPartialScope(input);
  if(!scope)return deny('INVALID_SCOPE');
  if(!gated())return deny('DISABLED');
  if(!ready())return deny('REVISION_BOUND_SQL_NOT_READY');
  if(busy)return deny('BUSY');
  if(attempted)return deny('MANUAL_RECONCILIATION_REQUIRED');
  busy=true;
  try{
   const first=bindPostPartialRearmProof(scope,await readback.inspect(scope));
   if(!gated())return deny('DISABLED');
   if(first.status!=='REVISION_BOUND_PROOF')return deny('EVIDENCE_REJECTED');
   if(await approved(scope,first)!==true||!gated())return deny('APPROVAL_REQUIRED');
   // The approved exact revision must still be current after async approval.
   const second=bindPostPartialRearmProof(scope,await readback.inspect(scope));
   if(!gated()||!ready()||second.status!=='REVISION_BOUND_PROOF'||
      second.revisionKey!==first.revisionKey)return deny('EVIDENCE_CHANGED');
   attempted=true; // Fail closed on timeout: never automatic replay or fallback.
   const {data,error}=await client.schema('public').rpc(
    'binance_bot_arm_protective_revision_bound',first.rpcArgs);
   if(error||data!==true)return deny('REARM_RECONCILIATION_REQUIRED');
   // A success reply is not a history/position audit; require independent review.
   return deny('REARM_REPORTED_AUDIT_REQUIRED');
  }catch{return deny(attempted?'REARM_RECONCILIATION_REQUIRED':'REVIEW_UNAVAILABLE');}
  finally{busy=false;}
 }});
}

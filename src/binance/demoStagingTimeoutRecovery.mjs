import { readStagingTimeoutRow } from './demoStagingTimeoutQuery.mjs';
import { normalizeStagingTimeoutDraft,classifyStagingTimeoutRow,timeoutResult } from './demoStagingTimeoutMatch.mjs';
import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';

// Read-only recovery after the existing durable coordinator reports uncertainty.
// The backend MUST retain the original draft across restart. This inspector
// never invokes a writer, a release RPC, the exchange or the trading runtime.
// Even a matched RESERVED row is not proof of whether exchange submit occurred.
export function createStagingTimeoutRecovery({accountId,query,enabled=()=>false}={}){
 const id=normalizeResearchAccountId(accountId);
 if(typeof query!=='function'||typeof enabled!=='function')throw Error('INVALID_TIMEOUT_RECOVERY');
 const scope=Object.freeze({accountId:id});
 const active=()=>{try{return enabled(scope)===true;}catch{return false;}};
 let busy=false;
 return Object.freeze({async inspect(originalDraft){
   if(!active())return timeoutResult('DISABLED');
   if(busy)return timeoutResult('BUSY');
   let draft;
   try{draft=normalizeStagingTimeoutDraft(originalDraft,id);}
   catch{return timeoutResult('INVALID_DRAFT');}
   if(!active())return timeoutResult('DISABLED');
   busy=true;
   try{
     const row=await readStagingTimeoutRow(query,id,draft.id);
     if(!active())return timeoutResult('DISABLED');
     return classifyStagingTimeoutRow(draft,row);
   }catch{return timeoutResult(active()?'READBACK_UNAVAILABLE':'DISABLED');}
   finally{busy=false;}
 }});
}

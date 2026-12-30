import {protectiveSellIntentBinding} from './protectiveSellIntentBinding.mjs';
import {protectiveSellDispatchProof} from './protectiveSellDispatchProof.mjs';
import {createProtectiveSellDispatchAuthorization} from './protectiveSellDispatchAuthorization.mjs';
import {createProtectiveSellExecutionRehearsal} from './protectiveSellExecutionRehearsal.mjs';
// Isolated staging only. No submitter, credentials, scheduler or exchange writes.
export function createProtectiveSellRuntimeComposition({rpc,readClaim,enabled=()=>false,isolatedStaging=()=>false}={}) {
 if(typeof rpc!=='function'||typeof readClaim!=='function'||typeof enabled!=='function'||typeof isolatedStaging!=='function')throw Error('INVALID_SELL_COMPOSITION');
 let stopped=false,busy=false,attempted=false;
 const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 const result=status=>Object.freeze({status,executionAllowed:false});
 const authorization=createProtectiveSellDispatchAuthorization({rpc,enabled:active,isolatedStaging:active});
 const recovery=createProtectiveSellExecutionRehearsal({readClaim,enabled:active});
 function snapshot(input){try{const p=protectiveSellDispatchProof(input);if(!p)return null;const v=Object.freeze({...p,decisionId:input.decisionId});return protectiveSellIntentBinding(v)?v:null;}catch{return null;}}
 return Object.freeze({
  revoke(){stopped=true;},
  async stage(input){
   if(!active()||busy||attempted)return result('DISABLED_OR_HELD');
   const p=snapshot(input);if(!p)return result('INVALID_IDENTITY');
   busy=true;attempted=true;
   try{
    const existing=await readClaim(p.accountId,p.exitId);
    if(!active())return result('HELD_REVIEW_REQUIRED');
    // Only an explicit null from a trusted reader means no existing claim.
    if(existing!==null)return result('HELD_REVIEW_REQUIRED');
    const a=await authorization.authorize(p);
    if(a.status!=='CLAIM_REPORTED_HELD'||!active())return result('HELD_REVIEW_REQUIRED');
    return await recovery.inspect(p);
   }catch{return result('HELD_REVIEW_REQUIRED');}finally{busy=false;}
  },
  async recover(input){
   if(!active()||busy)return result('DISABLED_OR_BUSY');
   const p=snapshot(input);if(!p)return result('INVALID_IDENTITY');
   busy=true;try{return await recovery.inspect(p);}finally{busy=false;}
  }
 });
}

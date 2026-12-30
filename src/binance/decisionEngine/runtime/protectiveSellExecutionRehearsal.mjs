import {protectiveSellSubmissionPlan} from './protectiveSellSubmissionPlan.mjs';
import {protectiveSellHeldRecovery} from './protectiveSellHeldRecovery.mjs';
// Offline/read-only composition. No credentials or submitter accepted.
export function createProtectiveSellExecutionRehearsal({readClaim,enabled=()=>false}={}){
 if(typeof readClaim!=='function'||typeof enabled!=='function')throw Error('INVALID_REHEARSAL');
 let busy=false;
 const deny=status=>Object.freeze({status,executionAllowed:false});
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return Object.freeze({async inspect(input){
  if(!active()||busy)return deny('DISABLED_OR_BUSY');
  const plan=protectiveSellSubmissionPlan(input);if(!plan)return deny('INVALID_PROOF');
  const accountId=input.accountId;busy=true;
  try{const claim=await readClaim(accountId,plan.id);if(!active())return deny('DISABLED');return protectiveSellHeldRecovery({claim,plan,accountId});}
  catch{return deny('CLAIM_UNVERIFIED');}finally{busy=false;}
 }});
}

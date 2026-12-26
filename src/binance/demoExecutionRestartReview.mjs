import {reviewExecutionClaimEvidence} from './demoExecutionClaimEvidence.mjs';
// Inspect-only after a process restart. No submission and no database writes.
export function createExecutionRestartReview({readClaim,enabled=()=>false}={}) {
  if(typeof readClaim!=='function'||typeof enabled!=='function')throw Error('INVALID_DEPENDENCY');
  const result=(status)=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
  return Object.freeze({async inspect(draft){
    try {
      if(enabled()!==true)return result('DISABLED');
      if(!draft||typeof draft.id!=='string')return result('INVALID_DRAFT');
      const row=await readClaim(Object.freeze({...draft}));
      if(enabled()!==true)return result('DISABLED');
      if(row===null)return result('ABSENCE_NOT_PROVEN');
      const checked=reviewExecutionClaimEvidence({draft,claim:row});
      return result(checked.accepted?'UNRESOLVED_RECORD_HELD':'RECONCILIATION_REQUIRED');
    }catch{return result('RECONCILIATION_REQUIRED');}
  }});
}

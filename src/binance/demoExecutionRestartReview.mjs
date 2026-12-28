import {reviewExecutionClaimEvidence} from './demoExecutionClaimEvidence.mjs';
import {equalDecimal} from './demoProtectedExecutionReview.mjs';

// Inspect-only after a process restart. No submission or database writes.
// A readback of the wrong economic quantity is NOT the original claim.
export function createExecutionRestartReview({readClaim,enabled=()=>false}={}) {
  if(typeof readClaim!=='function'||typeof enabled!=='function')throw Error('INVALID_DEPENDENCY');
  const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  return Object.freeze({async inspect(draft){
    try {
      if(!active())return result('DISABLED');
      if(!draft||typeof draft.id!=='string'||typeof draft.quantity!=='string')
        return result('INVALID_DRAFT');
      const row=await readClaim(Object.freeze({...draft}));
      if(!active())return result('DISABLED');
      if(row===null)return result('ABSENCE_NOT_PROVEN');
      const checked=reviewExecutionClaimEvidence({draft,claim:row});
      if(!checked.accepted||!equalDecimal(draft.quantity,row?.quantity))
        return result('RECONCILIATION_REQUIRED');
      return result('UNRESOLVED_RECORD_HELD');
    }catch{return result('RECONCILIATION_REQUIRED');}
  }});
}

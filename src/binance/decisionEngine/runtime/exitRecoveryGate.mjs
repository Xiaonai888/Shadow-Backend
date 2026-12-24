import {revisionMatches} from './exitRevision.mjs';
export function exitRecoveryGate({binding,position,controls,preview}={}){
 const result=status=>Object.freeze({status,executionAllowed:false});
 if(controls?.mode!=='SPOT_DEMO'||controls.manualStop!==false||controls.pendingOrder!==false||controls.accountSwitchPending!==false)return result('CONTROL_BLOCKED');
 if(!revisionMatches(binding,position)||position.verified!==true)return result('RECONCILIATION_REQUIRED');
 if(preview?.executionAllowed!==false||preview.researchOnly!==true)return result('INVALID_PREVIEW');
 return result(['STOP_LOSS_PREVIEW','TAKE_PROFIT_PREVIEW'].includes(preview.status)?'EXIT_REVIEW_REQUIRED':'NO_EXIT');
}

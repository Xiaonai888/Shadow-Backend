import {reviewStagingOutcome} from './demoStagingRecoveryGate.mjs';
export function createStagingRecoveryCoordinator({runtime,enabled=()=>false}) {
 if(typeof runtime!=='function'||typeof enabled!=='function')throw Error('INVALID_RUNTIME');
 let busy=false, held=false;
 const result=status=>Object.freeze({status,executionAllowed:false});
 return async draft=>{
 if(busy)return result('BUSY');
 if(held)return result('RECONCILIATION_REQUIRED');
 busy=true;
 try {
 if(enabled()!==true)return result('DISABLED');
 held=true;
 const outcome=reviewStagingOutcome(await runtime(structuredClone(draft)));
 return outcome.status==='HELD_FOR_REVIEW'&&enabled()===true?outcome:result('RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 };
}

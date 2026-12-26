import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';
const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
export function createJournaledStagingRuntime({accountId,journal,assembly,enabled=()=>false}){
 let busy=false,attempted=false;
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 function canonical(input){return Object.freeze({...normalizeStagingTimeoutDraft(input,accountId),status:'DRAFT_ONLY',executionAllowed:false,side:'BUY',type:'LIMIT',timeInForce:'GTC'});}
 return Object.freeze({async run(input){
 if(!active())return result('DISABLED');if(busy)return result('BUSY');if(attempted)return result('RECONCILIATION_REQUIRED');busy=true;
 try{const d=canonical(input);attempted=true;if(await journal.save(d)!==true||!active())return result('RECONCILIATION_REQUIRED');
 const r=await assembly.run(d);return result(active()&&r?.status==='HELD_FOR_REVIEW'&&r.executionAllowed===false?'HELD_FOR_REVIEW':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 },async inspect(id){if(!active())return result('DISABLED');if(busy)return result('BUSY');if(typeof id!=='string'||!/^shd_[a-f0-9]{32}$/.test(id))return result('INVALID_DRAFT');busy=true;
 try{const r=await journal.read(accountId,id);if(!active()||r?.executionAllowed!==false||r.retryAllowed!==false||r.releaseAllowed!==false)return result('RECONCILIATION_REQUIRED');const d=canonical(r.draft);if(d.id!==id)return result('RECONCILIATION_REQUIRED');const v=await assembly.inspect(d);return result(active()&&v?.executionAllowed===false&&v.retryAllowed===false&&v.releaseAllowed===false&&v.exchangeExecutionVerified===false&&['RESERVATION_AND_PROTECTION_MATCHED','UNKNOWN_RECORD_HELD','RECONCILED_RECORD_ONLY','ABSENT_NOT_PROVEN','RESERVATION_MISMATCH','PROTECTION_MISMATCH','READBACK_INVALID','READBACK_UNAVAILABLE'].includes(v.status)?v.status:'RECONCILIATION_REQUIRED');}catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 }});
}

import {matchesProtectedExecution} from './demoProtectedExecutionReview.mjs';
// Isolated staging only; no exchange submission or release.
export function createProtectedExecutionRuntime({write,read,normalize,review,enabled=()=>false}){
 if([write,read,normalize,review,enabled].some(x=>typeof x!=='function'))throw Error('INVALID_DEPENDENCY');
 let busy=false,held=false;
 const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
 const active=()=>{try{return enabled()===true}catch{return false}};
 return Object.freeze({async run(input){
 if(!active())return result('DISABLED');if(busy)return result('BUSY');if(held)return result('RECONCILIATION_REQUIRED');busy=true;
 try{const d=Object.freeze(normalize(structuredClone(input)));if(await review(d)!==true||!active())return result('REVIEW_BLOCKED');held=true;const w=await write(d);if(!active()||w?.status!=='WRITE_REPORTED'||w.executionAllowed!==false)return result('RECONCILIATION_REQUIRED');const row=await read(d);return result(active()&&matchesProtectedExecution(d,row)?'PROTECTED_RESERVATION_HELD':'RECONCILIATION_REQUIRED');}catch{return result('RECONCILIATION_REQUIRED')}finally{busy=false}
 }});
}

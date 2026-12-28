// Explicit, one-shot LIMIT dispatch -> central recovery handoff.
// Never submits a second order, schedules recovery, or calls release directly.
const ORDER=/^shd_[0-9a-f]{32}$/;
const observed=new Set(['CLEAR','RELEASED','RECONCILIATION_REQUIRED','DISABLED']);
const result=(status,fields={})=>Object.freeze({status,executionAllowed:false,...fields});

export function createDemoLimitRecoveryHandoff({dispatch,recovery,enabled=()=>false}={}) {
 if(typeof dispatch?.run!=='function'||typeof recovery?.run!=='function'||typeof enabled!=='function')
  throw Error('INVALID_HANDOFF');
 let busy=false,held=false;
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return Object.freeze({async run(id){
  if(!active())return result('DISABLED');
  if(busy)return result('BUSY');
  if(held)return result('RECOVERY_REQUIRED');
  if(typeof id!=='string'||!ORDER.test(id))return result('INVALID_SCOPE');
  busy=true;
  held=true; // Any ambiguous dispatch must never be attempted again in this instance.
  let confirmedScope=false;
  try{
   const dispatchResult=await dispatch.run(id);
   if(dispatchResult?.orderId!==id||dispatchResult.executionAllowed===true||
      !['ACKNOWLEDGED','RECONCILIATION_REQUIRED'].includes(dispatchResult.status))
    return result('RECOVERY_REQUIRED');
   confirmedScope=true;
   if(!active())return result('RECOVERY_REQUIRED',{orderId:id,recoveryObserved:'DISABLED'});
   // Global central recovery can be cached, pending, or for a different order.
   // NEVER turn its reported RELEASED/CLEAR into this order's verified release.
   const recoveryResult=await recovery.run(id);
   return result('RECOVERY_REQUIRED',{orderId:id,
    recoveryObserved:observed.has(recoveryResult?.status)?recoveryResult.status:'UNAVAILABLE'});
  }catch{
   // If recovery itself failed after a scoped dispatch, preserve the ID so
   // the caller can perform an independent database readback for that order.
   return result('RECOVERY_REQUIRED',confirmedScope?
    {orderId:id,recoveryObserved:'UNAVAILABLE'}:{});
  }finally{busy=false;}
 }});
}

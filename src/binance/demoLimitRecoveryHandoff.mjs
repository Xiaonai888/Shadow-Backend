// Explicit one-shot handoff. Never resubmits an order or releases a reservation.
export function createDemoLimitRecoveryHandoff({dispatch,recovery,enabled=()=>false}={}){
 if(typeof dispatch?.run!=='function'||typeof recovery?.run!=='function'||typeof enabled!=='function')throw Error('INVALID_HANDOFF');
 let busy=false,held=false;
 const result=(status,extra={})=>Object.freeze({status,executionAllowed:false,...extra});
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return Object.freeze({async run(id){
  if(!active())return result('DISABLED');
  if(busy)return result('BUSY');
  if(held)return result('RECOVERY_REQUIRED');
  if(typeof id!=='string'||!/^shd_[0-9a-f]{32}$/.test(id))return result('INVALID_SCOPE');
  busy=true;held=true;
  try{
   const d=await dispatch.run(id);
   if(d?.orderId!==id||!['ACKNOWLEDGED','RECONCILIATION_REQUIRED'].includes(d.status))return result('RECOVERY_REQUIRED');
   if(!active())return result('RECOVERY_REQUIRED');
   const r=await recovery.run();
   // Central recovery is global and may return cached results. Do not attribute
   // its release to this order without a durable scoped readback.
   return result('RECOVERY_REQUIRED',{orderId:id,recoveryObserved:['CLEAR','RELEASED','RECONCILIATION_REQUIRED','DISABLED'].includes(r?.status)?r.status:'UNAVAILABLE'});
  }catch{return result('RECOVERY_REQUIRED');}finally{busy=false;}
 }});
}

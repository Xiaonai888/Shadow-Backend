import {orderIntent} from './orderIntent.mjs';
import {createExecutionAtomicClaimAdapter} from './demoExecutionAtomicClaimAdapter.mjs';
import {createExecutionClaimReadback} from './demoExecutionClaimReadback.mjs';

// Isolated staging verification only. No submit(), retry(), release() or worker mount.
// Writes an *existing* durable reservation and checks it. Even success stays held.
const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
export function createExecutionAtomicFence({client,enabled=()=>false}={}) {
  if(!client||typeof enabled!=='function')throw Error('INVALID_DEPENDENCY');
  const claim=createExecutionAtomicClaimAdapter({client,enabled});
  const read=createExecutionClaimReadback({client});
  const active=()=>{try{return enabled()===true;}catch{return false;};};
  let busy=false;
  return Object.freeze({
    capabilities:Object.freeze({submit:false,retry:false,release:false,realTrading:false}),
    async stage(input){
      if(!active())return result('DISABLED');
      if(busy)return result('BUSY');
      busy=true;
      try {
        const intent=orderIntent(input);
        if(input?.id!==undefined&&input.id!==intent.id)return result('INVALID_INTENT');
        const reservation=await claim.reserve(intent);
        if(!active())return result('RECONCILIATION_REQUIRED');
        if(reservation.status!=='RESERVATION_PERSISTED_HELD')return result(reservation.status);
        const row=await read(intent);
        if(!active()||row===null||row.state!=='RESERVED')return result('RECONCILIATION_REQUIRED');
        // UNKNOWN is unresolved and remains held, but must never be described
        // as a freshly verified RESERVED claim after an atomic write.
        return result('ATOMIC_RESERVATION_VERIFIED_HELD');
      }catch{return result('RECONCILIATION_REQUIRED');}
      finally{busy=false;}
    },
    async inspect(input){
      if(!active())return result('DISABLED');
      try {
        const intent=orderIntent(input);
        if(input?.id!==undefined&&input.id!==intent.id)return result('INVALID_INTENT');
        const row=await read(intent);
        if(!active())return result('RECONCILIATION_REQUIRED');
        return result(row===null?'ABSENCE_NOT_PROVEN':'UNRESOLVED_RECORD_HELD');
      }catch{return result('RECONCILIATION_REQUIRED');}
    }
  });
}

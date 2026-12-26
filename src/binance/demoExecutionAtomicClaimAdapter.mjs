import {orderIntent} from './orderIntent.mjs';
import {createOrderReservationStore} from './orderReservationStore.mjs';

// A durable *reservation* claim, not an authorization to send an exchange order.
// The existing SQL 069 unique partial index is the cross-process authority.
const response = status => Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
export function createExecutionAtomicClaimAdapter({client,enabled=()=>false}={}) {
  if (!client || typeof enabled!=='function') throw Error('INVALID_DEPENDENCY');
  const store=createOrderReservationStore(client);
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  return Object.freeze({async reserve(input) {
    if(!active()) return response('DISABLED');
    try {
      // Always regenerate the stable ID server-side, never trust a supplied ID.
      const intent=orderIntent(input);
      if (input?.id!==undefined && input.id!==intent.id) return response('INVALID_INTENT');
      if(!active()) return response('DISABLED');
      const accepted=await store.reserve(intent);
      // A timeout, false, or ambiguous response never permits another attempt.
      if(!active()) return response('RECONCILIATION_REQUIRED');
      if(accepted!==true) return response('RECONCILIATION_REQUIRED');
      return response('RESERVATION_PERSISTED_HELD');
    } catch {return response('RECONCILIATION_REQUIRED');}
  }});
}

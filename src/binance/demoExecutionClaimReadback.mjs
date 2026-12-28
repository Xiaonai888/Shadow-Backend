import {reviewExecutionClaimEvidence} from './demoExecutionClaimEvidence.mjs';
import {equalDecimal} from './demoProtectedExecutionReview.mjs';

// Owner-authorized, trusted server-side client only. No keys/credentials logged.
// A missing row is NEVER evidence that a submission or reservation is safe to retry.
export function createExecutionClaimReadback({client}={}) {
  if(!client || typeof client.schema!=='function') throw Error('INVALID_CLIENT');
  return async draft=>{
    if(!draft || typeof draft.accountId!=='string'||typeof draft.id!=='string'||
       typeof draft.quantity!=='string') throw Error('INVALID_DRAFT');
    const scope=client.schema('public');
    const query=scope.from('binance_bot_order_reservations')
      .select('id,account_id,symbol,side,state,quantity')
      .eq('id',draft.id).eq('account_id',draft.accountId).limit(2);
    const {data,error}=await query;
    if(error||!Array.isArray(data)||data.length>1)throw Error('READBACK_UNAVAILABLE');
    if(data.length===0)return null;
    const row=data[0];
    // Flags are from this inspection-only adapter, not authorization from DB.
    const claim=Object.freeze({...row,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
    // An exact account/order/symbol/side match with the wrong quantity is NOT
    // evidence that the originally requested reservation was persisted.
    if(!reviewExecutionClaimEvidence({draft,claim}).accepted ||
       !equalDecimal(draft.quantity,row.quantity))
      throw Error('CLAIM_SCOPE_MISMATCH');
    return claim;
  };
}

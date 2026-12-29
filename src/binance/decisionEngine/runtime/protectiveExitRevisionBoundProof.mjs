import {normalizePostPartialScope,postPartialHold} from './protectiveExitPostPartialEvidence.mjs';

// The Stage 215 readback produces this key from account-scoped SQL 198/199
// history and current position. Decode it only as expected database values;
// it is NOT a signature, exchange permission, or independent SQL proof.
const INTEGER=/^(0|[1-9][0-9]{0,19})$/;
const POSITIVE_UNITS=/^[1-9][0-9]{0,47}$/;
const MILLIS=/^(0|[1-9][0-9]{0,15})$/;
const SCALE=10n**18n;
const deny=status=>postPartialHold(status);
const timestamp=s=>{
 if(!MILLIS.test(s))throw Error('INVALID_TIME');
 const ms=Number(s);
 if(!Number.isSafeInteger(ms)||ms<=0)throw Error('INVALID_TIME');
 const value=new Date(ms).toISOString();
 if(Date.parse(value)!==ms)throw Error('INVALID_TIME');
 return {ms,value};
};

export function bindPostPartialRearmProof(input,review){
 const scope=normalizePostPartialScope(input);
 if(!scope)return deny('INVALID_SCOPE');
 if(review?.status!=='PARTIAL_EXIT_REARM_REVIEW_READY'||
    review.executionAllowed!==false||review.rearmAllowed!==false||
    review.submitAllowed!==false||review.retryAllowed!==false||
    typeof review.revisionKey!=='string')return deny('UNVERIFIED_REVISION');
 try{
  const parts=review.revisionKey.split(':');
  if(parts.length!==9||parts[0]!==scope.accountId||
   parts[1]!==scope.entryReservationId||parts[2]!==scope.exitReservationId||
   parts[3]!==scope.symbol||!POSITIVE_UNITS.test(parts[4])||
   !INTEGER.test(parts[5])||!INTEGER.test(parts[7]))return deny('REVISION_SCOPE_MISMATCH');
  const quantity=BigInt(parts[4]);
  if(quantity<=0n||quantity>=10n**48n)return deny('INVALID_REMAINING');
  const last=timestamp(parts[6]);
  const armed=timestamp(parts[8]);
  if(last.ms<=armed.ms||BigInt(parts[5])<=BigInt(parts[7]))
   return deny('REVISION_NOT_ADVANCED');
  const integer=quantity/SCALE;
  const fraction=(quantity%SCALE).toString().padStart(18,'0');
  const remaining= `${integer}.${fraction}`;
  return Object.freeze({status:'REVISION_BOUND_PROOF',
   executionAllowed:false,rearmAllowed:false,submitAllowed:false,retryAllowed:false,
   revisionKey:review.revisionKey,
   rpcArgs:Object.freeze({
    p_account:scope.accountId,
    p_entry:scope.entryReservationId,
    p_exit:scope.exitReservationId,
    p_symbol:scope.symbol,
    p_expected_remaining:remaining,
    p_expected_last_trade_id:parts[5],
    p_expected_last_executed_at:last.value,
    p_expected_armed_trade_id:parts[7],
    p_expected_armed_executed_at:armed.value,
   })});
 }catch{return deny('INVALID_REVISION_PROOF');}
}

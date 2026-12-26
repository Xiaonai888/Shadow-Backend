import { buildLimitWireContract } from './demoRiskLimitWireContract.mjs';
import { units } from './demoRiskLimitBound.mjs';
import { parseDecimal } from './decisionEngine/core/decimal.mjs';

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SCALE=10n**16n;
const decimalEqual=(a,b)=>parseDecimal(a)===parseDecimal(b);
export const timeoutResult=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,
 releaseAllowed:false,exchangeExecutionVerified:false});

// Require the original trusted server-generated LIMIT draft; never construct
// a new reservation ID as a way to retry the uncertain write.
export function normalizeStagingTimeoutDraft(draft,accountId){
 if(typeof accountId!=='string'||!UUID.test(accountId)||
   typeof draft?.accountId!=='string'||!UUID.test(draft.accountId)||
   draft.accountId.toLowerCase()!==accountId.toLowerCase())throw Error('INVALID_SCOPE');
 const wire=buildLimitWireContract(draft);
 const q=units(wire.quantity),p=units(wire.price),r=units(draft.reservedQuote);
 const s=units(draft.stopPrice),t=units(draft.targetPrice);
 if(r*SCALE<q*p||s<=0n||s>=p||t<=p)throw Error('INVALID_DRAFT');
 return Object.freeze({accountId:accountId.toLowerCase(),id:wire.newClientOrderId,
   symbol:wire.symbol,quantity:wire.quantity,price:wire.price,reservedQuote:draft.reservedQuote,
   stopPrice:draft.stopPrice,targetPrice:draft.targetPrice});
}

// State is classified only after exact scope, reservation and protection match.
// PostgreSQL numeric(48,18) values may have trailing zeros: compare as BigInt
// units at 18 decimal places rather than coercing to Number or slicing digits.
export function classifyStagingTimeoutRow(d,row){
 if(row===null)return timeoutResult('ABSENT_NOT_PROVEN');
 try{
   if(row?.account_id!==d.accountId||row.id!==d.id||row.symbol!==d.symbol||
     row.side!=='BUY'||row.order_type!=='LIMIT'||
     !['RESERVED','UNKNOWN','RECONCILED'].includes(row.state)||
     !decimalEqual(row.quantity,d.quantity)||!decimalEqual(row.limit_price,d.price)||
     !decimalEqual(row.reserved_quote,d.reservedQuote))
     return timeoutResult('RESERVATION_MISMATCH');
   if(row.protection_id!==d.id||row.protection_account_id!==d.accountId||
     row.protection_symbol!==d.symbol||!decimalEqual(row.entry_price,d.price)||
     !decimalEqual(row.stop_price,d.stopPrice)||!decimalEqual(row.target_price,d.targetPrice))
     return timeoutResult('PROTECTION_MISMATCH');
   return timeoutResult({
     RESERVED:'RESERVATION_AND_PROTECTION_MATCHED',
     UNKNOWN:'UNKNOWN_RECORD_HELD',
     RECONCILED:'RECONCILED_RECORD_ONLY'
   }[row.state]);
 }catch{return timeoutResult('READBACK_INVALID');}
}

// Pure, fail-closed review of a completed partial SELL before manual re-arm.
// The database is authoritative; these observations never authorize exchange IO.
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ID=/^shd_[a-f0-9]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const DECIMAL=/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,18})?$/;
const INTEGER=/^(?:0|[1-9][0-9]{0,19})$/;
const units=v=>{if(typeof v!=='string'||!DECIMAL.test(v))throw Error('INVALID_DECIMAL');const [a,b='']=v.split('.');return BigInt(a)*10n**18n+BigInt(b.padEnd(18,'0'));};
const stamp=v=>{const n=typeof v==='string'?Date.parse(v):NaN;if(!Number.isFinite(n)||!v.includes('T'))throw Error('INVALID_TIMESTAMP');return n;};
export const postPartialHold=status=>Object.freeze({status,executionAllowed:false,rearmAllowed:false,submitAllowed:false,retryAllowed:false});
export function normalizePostPartialScope(input={}){
 const {accountId,entryReservationId,exitReservationId,symbol}=input??{};
 if(typeof accountId!=='string'||!UUID.test(accountId)||!ID.test(entryReservationId??'')||
  !ID.test(exitReservationId??'')||entryReservationId===exitReservationId||!SYMBOL.test(symbol??''))return null;
 return Object.freeze({accountId:accountId.toLowerCase(),entryReservationId,exitReservationId,symbol});
}
export function reviewPostPartialEvidence(scope,records){
 const s=normalizePostPartialScope(scope);if(!s)return postPartialHold('INVALID_SCOPE');
 try{
  const {history:h,order:r,state:p,position:q,claims,pending,settledVerified}=records??{};
  if(settledVerified!==true||!Array.isArray(claims)||claims.length!==0||
     !Array.isArray(pending)||pending.length!==0)return postPartialHold('UNRESOLVED_OR_UNVERIFIED');
  const c=h?.claim_snapshot;
  if(h?.account_id!==s.accountId||h?.entry_reservation_id!==s.entryReservationId||
     h?.exit_reservation_id!==s.exitReservationId||
     c?.account_id!==s.accountId||c?.entry_reservation_id!==s.entryReservationId||
     c?.exit_reservation_id!==s.exitReservationId||c?.symbol!==s.symbol||
     r?.id!==s.exitReservationId||r?.account_id!==s.accountId||
     r?.symbol!==s.symbol||r?.side!=='SELL'||r?.state!=='RECONCILED'||
     p?.reservation_id!==s.entryReservationId||p?.account_id!==s.accountId||p?.symbol!==s.symbol||
     q?.account_id!==s.accountId||q?.symbol!==s.symbol||
     q?.base_asset+q?.quote_asset!==s.symbol||q?.quote_asset!=='USDT')
   return postPartialHold('SCOPE_MISMATCH');
  if(typeof p?.last_trade_id!=='string'||!INTEGER.test(p.last_trade_id)||
     typeof q?.last_trade_id!=='string'||!INTEGER.test(q.last_trade_id)||
     typeof p?.armed_trade_id!=='string'||!INTEGER.test(p.armed_trade_id))
   return postPartialHold('INVALID_REVISION');
  const original=units(r.quantity),remaining=units(h.remaining_quantity),
   positionQty=units(q.quantity),stateQty=units(p.quantity);
  if(original<=0n||remaining<=0n||remaining>=original||
     remaining!==positionQty||remaining!==stateQty)return postPartialHold('QUANTITY_MISMATCH');
  const lastTime=stamp(p.last_executed_at),positionTime=stamp(q.last_executed_at),
   armedTime=stamp(p.armed_executed_at);
  if(lastTime!==positionTime||p.last_trade_id!==q.last_trade_id||
     armedTime>=lastTime||BigInt(p.armed_trade_id)>=BigInt(p.last_trade_id))
   return postPartialHold('REVISION_NOT_READY');
  // The old arm must match the historical claim's bound revision.
  if(String(c.bound_last_trade_id)!==p.armed_trade_id||
     stamp(c.bound_last_executed_at)!==armedTime)
   return postPartialHold('HISTORY_REVISION_MISMATCH');
  const revisionKey=[s.accountId,s.entryReservationId,s.exitReservationId,s.symbol,
   remaining.toString(),p.last_trade_id,String(lastTime),p.armed_trade_id,String(armedTime)].join(':');
  return Object.freeze({...postPartialHold('PARTIAL_EXIT_REARM_REVIEW_READY'),revisionKey});
 }catch{return postPartialHold('INVALID_EVIDENCE');}
}

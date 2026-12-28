import {parseDecimal,formatDecimal} from './decisionEngine/core/decimal.mjs';
import {assessRecoveryEvidence} from './recoveryEvidenceGate.mjs';

const TERMINAL_PARTIAL=new Set(['CANCELED','EXPIRED','EXPIRED_IN_MATCH']);
const held=status=>Object.freeze({status,executionAllowed:false,safeToRelease:false,
  submitAllowed:false,retryAllowed:false,positionWriteAllowed:false});

/** Read-only, exact-decimal evidence for a terminal order with SOME fills.
 * It is not a ledger verification, accounting instruction, exit size or release
 * authority. The existing full-fill-only SQL verifier stays authoritative.
 */
export function reviewRecoveryTerminalPartial({reservation,order,trades,baseAsset}={}){
  if(!TERMINAL_PARTIAL.has(order?.status))return held('NOT_TERMINAL_PARTIAL');
  // Scope the base asset to the only supported quote market (USDT).
  if(typeof baseAsset!=='string'||!(/^[A-Z0-9]{1,16}$/).test(baseAsset)||
     reservation?.symbol!==`${baseAsset}USDT`)
    return held('PARTIAL_MARKET_SCOPE_MISMATCH');
  const evidence=assessRecoveryEvidence({reservation,order,trades,baseAsset});
  if(evidence.status!=='TERMINAL_PARTIAL_REQUIRES_REVIEW'||
     evidence.executionAllowed!==false||evidence.safeToRelease!==false)
    return held('PARTIAL_EVIDENCE_UNVERIFIED');
  try{
    // The original order must match the durable reservation, not just the
    // executed subset. A string decimal is required; JS floats are forbidden.
    const requested=parseDecimal(reservation.quantity);
    const original=parseDecimal(order.origQty);
    const executed=parseDecimal(order.executedQty);
    const quote=parseDecimal(order.cummulativeQuoteQty);
    if(requested<=0n||original!==requested||executed<=0n||
       executed>=requested||quote<=0n)return held('PARTIAL_QUANTITY_MISMATCH');
    let baseCommission=0n;
    for(const trade of trades){
      const fee=parseDecimal(trade.commission);
      if(fee<0n||![baseAsset,'USDT'].includes(trade.commissionAsset))
        return held('PARTIAL_FEE_UNVERIFIED');
      if(trade.commissionAsset===baseAsset)baseCommission+=fee;
    }
    // Net base is informational ONLY. Never route it to a SELL reservation;
    // pre-existing holdings and already-sold quantities still require a ledger.
    if(reservation.side==='BUY'&&baseCommission>=executed)
      return held('PARTIAL_NET_BASE_INVALID');
    return Object.freeze({
      ...held('TERMINAL_PARTIAL_EVIDENCE_HELD'),
      reservationId:reservation.id,accountId:reservation.account_id,
      symbol:reservation.symbol,side:reservation.side,
      filledBase:formatDecimal(executed),
      remainingBase:formatDecimal(requested-executed),
      quoteQuantity:formatDecimal(quote),
      ...(reservation.side==='BUY'?{netBoughtBase:formatDecimal(executed-baseCommission)}:{}),
      tradeCount:trades.length,
    });
  }catch{return held('PARTIAL_QUANTITY_UNVERIFIED');}
}

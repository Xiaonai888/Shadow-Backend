const ID=/^shd_[0-9a-f]{32}$/;
const deny=status=>Object.freeze({status,accepted:false,executionAllowed:false,releaseClaim:false});
/** Require independent, terminal ledger evidence before marking an order resolved. */
export function verifyReconciliationEvidence({reservation,summary,ledgerVerified}={}) {
  if (!ID.test(reservation?.id??'') || !['BUY','SELL'].includes(reservation.side) ||
      reservation.state!=='RECONCILED' || ledgerVerified!==true ||
      summary?.orderId!==reservation.id || summary?.accountId!==reservation.account_id ||
      summary?.symbol!==reservation.symbol || summary?.side!==reservation.side)
    return deny('LEDGER_EVIDENCE_REQUIRED');
  if (!['FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED'].includes(summary.status))
    return deny('NONTERMINAL_ORDER');
  if (summary.status==='FILLED' && summary.quantity!==reservation.quantity)
    return deny('FILL_QUANTITY_REQUIRES_REVIEW');
  return Object.freeze({status:'RECONCILIATION_EVIDENCE_ACCEPTED',accepted:true,
    orderId:reservation.id,executionAllowed:false,releaseClaim:false});
}

// Pure offline account-scoped audit of an existing full-fill ledger snapshot.
// A match is observational: the database verifier and atomic release remain
// authoritative. This module has no network, RPC, submit or release function.
const SCALE = 10n ** 18n;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ID = /^shd_[0-9a-f]{32}$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,18})?$/;
const TRADE_ID = /^(0|[1-9][0-9]{0,19})$/;
const DENIED = Object.freeze({status:'RECONCILIATION_REQUIRED',
  consistent:false,requiresDatabaseVerification:true,executionAllowed:false});
const MATCHED = Object.freeze({status:'FULL_FILL_ACCOUNTING_MATCH_ONLY',
  consistent:true,requiresDatabaseVerification:true,executionAllowed:false});
function units(value) {
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw Error('INVALID_DECIMAL');
  const [whole,fraction=''] = value.split('.');
  return BigInt(whole)*SCALE + BigInt(fraction.padEnd(18,'0'));
}
function ledgerMatches({reservation,summary,events}) {
  if (!reservation || !UUID.test(reservation.account_id ?? '') ||
      !ID.test(reservation.id ?? '') ||
      !/^[A-Z0-9]{2,20}$/.test(reservation.symbol ?? '') ||
      !['BUY','SELL'].includes(reservation.side) ||
      !['RESERVED','UNKNOWN','RECONCILED'].includes(reservation.state) ||
      summary?.status !== 'FILLED' ||
      !Array.isArray(events) || events.length<1 || events.length>20 ||
      !Array.isArray(summary.tradeIds) || summary.tradeIds.length!==events.length ||
      !summary.fees || typeof summary.fees !== 'object' ||
      Array.isArray(summary.fees)) return false;
  let quantity=0n, quote=0n;
  const fees=new Map(), ids=[], seen=new Set();
  for (const event of events) {
    const id=String(event?.trade_id ?? '');
    if (!TRADE_ID.test(id) || seen.has(id) ||
        event.reservation_id !== reservation.id ||
        event.account_id !== reservation.account_id ||
        event.symbol !== reservation.symbol || event.side !== reservation.side ||
        typeof event.commission_asset !== 'string' ||
        !/^[A-Z0-9]{1,20}$/.test(event.commission_asset)) return false;
    seen.add(id);ids.push(id);
    const q=units(event.quantity), v=units(event.quote_quantity),
      f=units(event.commission);
    if (q<=0n || v<=0n) return false;
    quantity+=q;quote+=v;
    fees.set(event.commission_asset,(fees.get(event.commission_asset)??0n)+f);
  }
  ids.sort();
  if (summary.tradeIds.some((id,i)=>id!==ids[i])) return false;
  if (quantity!==units(reservation.quantity) ||
      quantity!==units(summary.quantity) || quote!==units(summary.quoteQuantity)) return false;
  if (Object.keys(summary.fees).length!==fees.size) return false;
  for (const [asset,value] of fees) {
    if (!Object.hasOwn(summary.fees,asset) || units(summary.fees[asset])!==value) return false;
  }
  return true;
}
export function auditPositionFullFill(input) {
  try {return ledgerMatches(input) ? MATCHED : DENIED;}
  catch {return DENIED;}
}

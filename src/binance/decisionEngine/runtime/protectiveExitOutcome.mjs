// Pure classification of a verified protective SELL ledger. No writes or execution.
const decimal = /^(?:0|[1-9]\d{0,29})(?:\.\d{1,18})?$/;
function units(v) {
  if (typeof v !== 'string' || !decimal.test(v)) throw Error('INVALID_QUANTITY');
  const [a,b='']=v.split('.'); return BigInt(a)*10n**18n+BigInt(b.padEnd(18,'0'));
}
const hold = status => Object.freeze({status,executionAllowed:false,releaseClaim:false});
// Inputs must be obtained from the trusted database, not an HTTP request body.
export function classifyProtectiveExit({claim, reservation, summary, position, ledgerVerified, baseCommission}={}) {
  try {
    if (!claim || !reservation || !position || !summary || ledgerVerified !== true ||
      !/^shd_[a-f0-9]{32}$/.test(claim.exit_reservation_id ?? '') ||
      claim.exit_reservation_id !== reservation.id || claim.account_id !== reservation.account_id ||
      claim.account_id !== position.account_id || claim.symbol !== reservation.symbol ||
      claim.symbol !== position.symbol || reservation.side !== 'SELL' || reservation.state !== 'RECONCILED') return hold('UNVERIFIED_EXIT');
    if (!['FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED'].includes(summary.status)) return hold('NONTERMINAL_EXIT');
    const before=units(claim.quantity), requested=units(reservation.quantity), filled=units(summary.quantity), fee=units(baseCommission), remaining=units(position.quantity);
    if (before===0n || requested!==before || filled>requested || filled+fee>before || remaining!==before-filled-fee || (filled===0n && fee!==0n) || (summary.status==='FILLED' && filled!==requested)) return hold('QUANTITY_MISMATCH');
    if (filled===0n) return hold('ZERO_FILL_REQUIRES_CLAIM_REVIEW');
    if (remaining===0n) return hold('POSITION_CLOSED_VERIFIED');
    return hold('PARTIAL_EXIT_REQUIRES_REBIND');
  } catch { return hold('INVALID_EXIT_EVIDENCE'); }
}

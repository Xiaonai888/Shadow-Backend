import {parseProtectionDecimal as dec, formatProtectionDecimal as fmt, PROTECTION_SCALE as S} from './protectionDecimal.mjs';
// Price samples must come from a trusted market-data adapter, never an HTTP body.
export function evaluateDemoProtection(policy, quote, {now = Date.now(), maxAgeMs = 15000} = {}) {
  if (policy?.mode !== 'SPOT_DEMO' || policy.side !== 'SELL' || policy.status !== 'ARMED') return {status:'BLOCKED',reason:'NOT_ARMED'};
  if (!quote || quote.symbol !== policy.symbol || quote.verified !== true || !Number.isSafeInteger(quote.at) || quote.at > now || now - quote.at > maxAgeMs) return {status:'BLOCKED',reason:'STALE_OR_UNVERIFIED_QUOTE'};
  try {
    const bid = dec(quote.bid), stop = dec(policy.stopPrice), take = dec(policy.takePrice);
    const oldPeak = dec(policy.peakPrice), peak = bid > oldPeak ? bid : oldPeak;
    let effectiveStop = stop;
    if (policy.trailingPercent !== null) {
      const trail = dec(policy.trailingPercent);
      const trailingStop = peak * (100n * S - trail) / (100n * S);
      if (trailingStop > effectiveStop) effectiveStop = trailingStop;
    }
    const trigger = bid <= effectiveStop ? 'STOP_LOSS' : bid >= take ? 'TAKE_PROFIT' : null;
    return Object.freeze({status:trigger ? 'TRIGGERED' : 'WATCHING', trigger, symbol:policy.symbol, positionId:policy.positionId, bid:fmt(bid), effectiveStop:fmt(effectiveStop), peakPrice:fmt(peak), quoteAt:quote.at, expectedRevision:policy.revision});
  } catch {return {status:'BLOCKED',reason:'INVALID_PRICE_OR_POLICY'};}
}

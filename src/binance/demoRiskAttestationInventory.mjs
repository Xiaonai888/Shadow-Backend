import { parseDecimal, formatDecimal } from './decisionEngine/core/decimal.mjs';
import { normalizeResearchLedger } from './researchAccountValuation.mjs';

// Use the existing active-account ledger contract. Canonical decimal strings
// prevent precision loss and allow exact comparison across two reads.
export function normalizeAttestationInventory({accountId,ledger,nowMs}={}){
  const l=normalizeResearchLedger({accountId,ledger,nowMs});
  const inventory=l.positions.map(p=>Object.freeze({
    symbol:p.symbol,base:p.base,quantity:formatDecimal(parseDecimal(p.quantity)),
    costQuote:formatDecimal(parseDecimal(p.costQuote))
  })).sort((a,b)=>a.symbol<b.symbol?-1:a.symbol>b.symbol?1:0);
  return Object.freeze({accountId:l.accountId,at:l.at,
    dailyPnl:formatDecimal(parseDecimal(l.dailyPnl)),
    maxDailyLoss:formatDecimal(parseDecimal(l.maxDailyLoss)),
    inventory:Object.freeze(inventory)});
}

// A second ledger read must not differ in inventory or risk controls.
// This is observational, not a database lock or protection against ABA.
export function sameAttestationInventory(before,after){
  return !!before&&!!after&&before.accountId===after.accountId&&
    after.at>=before.at&&before.dailyPnl===after.dailyPnl&&
    before.maxDailyLoss===after.maxDailyLoss&&
    JSON.stringify(before.inventory)===JSON.stringify(after.inventory);
}

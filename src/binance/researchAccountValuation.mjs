import { parseDecimal, formatDecimal } from './decisionEngine/core/decimal.mjs';
import { normalizeResearchAccountId, normalizeResearchAccountSnapshot, isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';

const SCALE=parseDecimal('1');
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const ASSET=/^[A-Z0-9]{1,20}$/;
const max=(a,b)=>a>b?a:b;
const pos=v=>{const n=parseDecimal(v);if(n<=0n)throw Error('INVALID_POSITIVE');return n;};
const nonneg=v=>{const n=parseDecimal(v);if(n<0n)throw Error('INVALID_NONNEGATIVE');return n;};

export function normalizeResearchLedger({accountId,ledger,nowMs}={}) {
  const id=normalizeResearchAccountId(accountId);
  if(ledger?.accountId!==id||ledger.mode!=='SPOT_DEMO'||ledger.status!=='LEDGER_READY'||
     ledger.researchOnly!==true||ledger.executionAllowed!==false||ledger.databaseEnabled!==true||
     ledger.pending!==false||!isResearchObservationFresh(ledger.at,nowMs)||
     !Array.isArray(ledger.positions)||ledger.positions.length>10)
    throw Error('LEDGER_UNVERIFIED');
  const pnl=parseDecimal(ledger.dailyPnl), limit=pos(ledger.maxDailyLoss);
  if(pnl<=-limit||limit>parseDecimal('1000000'))throw Error('DAILY_LOSS_BLOCKED');
  const seen=new Set();
  const positions=ledger.positions.map(p=>{
    if(typeof p?.symbol!=='string'||!SYMBOL.test(p.symbol)||typeof p.base!=='string'||
       !ASSET.test(p.base)||p.base==='USDT'||p.quote!=='USDT'||p.base+p.quote!==p.symbol||seen.has(p.base))
      throw Error('POSITION_SCOPE_INVALID');
    seen.add(p.base);pos(p.quantity);nonneg(p.costQuote);
    return Object.freeze({symbol:p.symbol,base:p.base,quote:p.quote,quantity:p.quantity,costQuote:p.costQuote});
  });
  return Object.freeze({accountId:id,mode:'SPOT_DEMO',at:ledger.at,dailyPnl:ledger.dailyPnl,
    maxDailyLoss:ledger.maxDailyLoss,positions:Object.freeze(positions),
    databaseEnabled:true,pending:false,status:'LEDGER_READY',researchOnly:true,executionAllowed:false});
}

/**
 * Exact conservative USDT account valuation for a bot-managed account.
 * Untracked assets, locked funds, missing marks or quantity discrepancies
 * are NOT treated as zero. Daily loss is UTC realized net bot-ledger loss,
 * not unrealized drawdown. No exchange-event freshness or order authority.
 */
export function valueResearchAccount({accountId,ledger,balance,quotes,nowMs}={}) {
  const l=normalizeResearchLedger({accountId,ledger,nowMs});
  if(balance?.researchOnly!==true||balance.executionAllowed!==false||
     !isResearchObservationFresh(balance.at,nowMs)||!Array.isArray(balance.balances)||
     balance.balances.length<1||balance.balances.length>11||
     !Array.isArray(quotes)||quotes.length!==l.positions.length)
    throw Error('BALANCE_OR_MARK_UNVERIFIED');
  const assets=new Map();
  for(const b of balance.balances){
    if(typeof b?.asset!=='string'||!ASSET.test(b.asset)||assets.has(b.asset))
      throw Error('BALANCE_SCOPE_INVALID');
    const free=nonneg(b.free), locked=nonneg(b.locked);
    if(locked!==0n)throw Error('LOCKED_BALANCE_UNVERIFIED');
    assets.set(b.asset,free);
  }
  if(!assets.has('USDT'))throw Error('USDT_BALANCE_MISSING');
  const available=assets.get('USDT');assets.delete('USDT');
  const marks=new Map();
  for(const q of quotes){
    if(typeof q?.symbol!=='string'||marks.has(q.symbol)||!isResearchObservationFresh(q.at,nowMs)||
       q.quoteTimestampBasis!=='SERVER_RECEIVE'||q.quoteSource!=='TESTNET_BOOK_TICKER'||
       !Number.isSafeInteger(q.quoteRequestedAt)||q.quoteRequestedAt<0||
       q.quoteReceivedAt!==q.at||!isResearchObservationFresh(q.quoteRequestedAt,nowMs)||
       q.at<q.quoteRequestedAt||q.at-q.quoteRequestedAt>2000)
      throw Error('MARK_UNVERIFIED');
    const bid=pos(q.bid),ask=pos(q.ask);
    if(ask<bid)throw Error('MARK_CROSSED');
    marks.set(q.symbol,{bid,ask,at:q.quoteRequestedAt,base:q.base,quote:q.quote});
  }
  let equity=available, exposure=0n, at=Math.min(l.at,balance.at);
  for(const p of l.positions){
    const qty=pos(p.quantity), mark=marks.get(p.symbol);
    if(assets.get(p.base)!==qty||!mark||mark.base!==p.base||mark.quote!=='USDT')
      throw Error('POSITION_BALANCE_MISMATCH');
    assets.delete(p.base);
    // Equity rounded down at bid; exposure rounded up at ask or historical cost.
    equity+=qty*mark.bid/SCALE;
    exposure+=max(nonneg(p.costQuote),(qty*mark.ask+SCALE-1n)/SCALE);
    at=Math.min(at,mark.at);
  }
  if([...assets.values()].some(v=>v!==0n))throw Error('UNTRACKED_ASSET');
  const dailyLoss=max(0n,-parseDecimal(l.dailyPnl));
  return normalizeResearchAccountSnapshot({accountId:l.accountId,nowMs,account:{
    accountId:l.accountId,mode:'SPOT_DEMO',at,equity:formatDecimal(equity),available:formatDecimal(available),
    exposure:formatDecimal(exposure),dailyLoss:formatDecimal(dailyLoss),openPositions:l.positions.length
  }});
}

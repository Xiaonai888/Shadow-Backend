import {riskUnits} from './demoRiskPolicyValidation.mjs';
const S=10n**16n;
const fmt=n=>`${n/S}.${String(n%S).padStart(16,'0')}`;
// Internal adapter only. Source must provide a consistent durable account snapshot.
export function aggregateDemoRiskEvidence(raw,intent,now=Date.now()){
 if(raw?.accountId!==intent.accountId||raw.mode!=='SPOT_DEMO'||raw.complete!==true||!Number.isSafeInteger(raw.at)||raw.at>now||now-raw.at>15000||!Array.isArray(raw.positions)||!Array.isArray(raw.pendingBuys)||raw.positions.length>100||raw.pendingBuys.length>100)throw Error('PORTFOLIO_UNAVAILABLE');
 let exposure=0n,pending=0n;const symbols=new Set(),ids=new Set();
 for(const p of raw.positions){if(!/^[A-Z0-9]{2,16}USDT$/.test(p.symbol)||symbols.has(p.symbol)||p.verified!==true)throw Error('POSITION_INVALID');symbols.add(p.symbol);const cost=riskUnits(p.costQuote),value=riskUnits(p.valuationQuote);exposure+=cost>value?cost:value;}
 for(const p of raw.pendingBuys){if(typeof p.id!=='string'||!p.id||ids.has(p.id)||p.verified!==true)throw Error('PENDING_INVALID');ids.add(p.id);pending+=riskUnits(p.reservedQuote);}
 return Object.freeze({accountId:raw.accountId,mode:raw.mode,complete:true,at:raw.at,symbol:intent.symbol,exposureQuote:fmt(exposure),pendingBuyQuote:fmt(pending)});
}

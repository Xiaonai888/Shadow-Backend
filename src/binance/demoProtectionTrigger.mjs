import {parseProtectionDecimal as dec,formatProtectionDecimal as fmt,PROTECTION_SCALE as S} from './protectionDecimal.mjs';
export function evaluateDemoProtection(policy,quote,{now=Date.now(),maxAgeMs=15000}={}){
 if(policy?.mode!=='SPOT_DEMO'||policy.side!=='SELL'||policy.status!=='ARMED')return {status:'BLOCKED',reason:'NOT_ARMED'};
 if(!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<0||maxAgeMs>15000||!quote||quote.symbol!==policy.symbol||quote.verified!==true||!Number.isSafeInteger(quote.at)||quote.at<0||quote.at>now||now-quote.at>maxAgeMs)return {status:'BLOCKED',reason:'STALE_OR_UNVERIFIED_QUOTE'};
 try{const bid=dec(quote.bid),stop=dec(policy.stopPrice),take=dec(policy.takePrice),entry=dec(policy.entryPrice),oldPeak=dec(policy.peakPrice);dec(policy.quantity);
 if(!Number.isSafeInteger(policy.revision)||policy.revision<0||policy.revision>=Number.MAX_SAFE_INTEGER||stop>=entry||take<=entry||oldPeak<entry)throw Error('INVALID_POLICY');
 const peak=bid>oldPeak?bid:oldPeak;let effectiveStop=stop;
 if(policy.trailingPercent!==null){const trail=dec(policy.trailingPercent);if(trail<S/100n||trail>50n*S)throw Error('INVALID_TRAIL');const t=peak*(100n*S-trail)/(100n*S);if(t>effectiveStop)effectiveStop=t;}
 const trigger=bid<=effectiveStop?'STOP_LOSS':bid>=take?'TAKE_PROFIT':null;
 return Object.freeze({status:trigger?'TRIGGERED':'WATCHING',trigger,symbol:policy.symbol,positionId:policy.positionId,bid:fmt(bid),effectiveStop:fmt(effectiveStop),peakPrice:fmt(peak),quoteAt:quote.at,expectedRevision:policy.revision});
 }catch{return {status:'BLOCKED',reason:'INVALID_PRICE_OR_POLICY'}}
}

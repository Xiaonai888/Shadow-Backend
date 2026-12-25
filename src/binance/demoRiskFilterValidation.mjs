import {riskUnits} from './demoRiskPolicyValidation.mjs';
const SCALE=10n**16n;
export function checkDemoRiskFilters(intent,market){
 try{
 if(market?.symbol!==intent.symbol||market.quote!=='USDT'||market.base+market.quote!==intent.symbol)return false;
 if(!['BUY','SELL'].includes(intent.side))return false;
 const q=riskUnits(intent.quantity), step=riskUnits(market.step), min=riskUnits(market.minQty), max=riskUnits(market.maxQty), bid=riskUnits(market.bid), ask=riskUnits(market.ask), notional=riskUnits(market.minNotional);
 return q>0n&&step>0n&&min<=max&&q>=min&&q<=max&&q%step===0n&&bid>0n&&ask>=bid&&q*bid>=notional*SCALE;
 }catch{return false;}
}

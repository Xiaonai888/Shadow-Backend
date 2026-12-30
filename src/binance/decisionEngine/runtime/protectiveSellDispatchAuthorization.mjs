import {protectiveSellDispatchProof} from './protectiveSellDispatchProof.mjs';
// Staging adapter only. SQL authorization must be independently implemented.
export function createProtectiveSellDispatchAuthorization({rpc,enabled=()=>false,isolatedStaging=()=>false}={}) {
 if(typeof rpc!=='function') throw Error('RPC_REQUIRED');
 let held=false;
 const active=()=>{try{return enabled()===true && isolatedStaging()===true;}catch{return false;}};
 const result=status=>Object.freeze({status,executionAllowed:false});
 return Object.freeze({async authorize(input){
  if(held||!active())return result('DISABLED_OR_HELD');
  const p=protectiveSellDispatchProof(input);
  if(!p)return result('INVALID_PROOF');
  held=true;
  try {
   const r=await rpc('binance_bot_authorize_protective_sell_dispatch',{p_account:p.accountId,p_entry:p.entryId,p_exit:p.exitId,p_symbol:p.symbol,p_quantity:p.quantity,p_trigger:p.trigger,p_trade_id:p.tradeId,p_executed_at:p.executedAt});
   if(r?.error||r?.data!==true||!active())return result('HELD_REVIEW_REQUIRED');
   return result('CLAIM_REPORTED_HELD');
  }catch{return result('HELD_REVIEW_REQUIRED');}
 }});
}

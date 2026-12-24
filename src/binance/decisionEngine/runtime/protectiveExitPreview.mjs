import {parseDecimal} from '../core/decimal.mjs';
import {validateProtection} from './protectiveState.mjs';
export function protectiveExitPreview({record,position,quote,controls,nowMs}={}){
 const result=status=>Object.freeze({status,executionAllowed:false,researchOnly:true});
 try{
 if(controls?.mode!=='SPOT_DEMO'||controls.manualStop!==false||controls.pendingOrder!==false||controls.accountSwitchPending!==false)return result('CONTROL_BLOCKED');
 const {stop,target}=validateProtection({record,position,nowMs});
 if(quote?.symbol!==record.symbol||!Number.isSafeInteger(quote.eventMs)||quote.eventMs>nowMs||nowMs-quote.eventMs>=15000)return result('QUOTE_STALE');
 const bid=parseDecimal(quote.bid),ask=parseDecimal(quote.ask);
 if(bid<=0n||ask<bid)return result('QUOTE_INVALID');
 return result(bid<=stop?'STOP_LOSS_PREVIEW':bid>=target?'TAKE_PROFIT_PREVIEW':'HOLD');
 }catch{return result('PROTECTION_UNAVAILABLE');}
}

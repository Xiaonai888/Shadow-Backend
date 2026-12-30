import {orderIntent} from '../../orderIntent.mjs';
import {protectiveSellDispatchProof} from './protectiveSellDispatchProof.mjs';
export function protectiveSellIntentBinding(input){
 try {const p=protectiveSellDispatchProof(input); if(!p)return null;
 const intent=orderIntent({accountId:p.accountId,decisionId:input.decisionId,symbol:p.symbol,side:'SELL',quantity:p.quantity});
 return intent.id===p.exitId?intent:null;
 }catch{return null;}
}

import {units,decimal} from './positionDecimal.mjs';
// Weighted average cost; third-asset fees require separate valuation.
export function applyFill(position,fill,{base,quote,side}){
 if(!/^[A-Z0-9]{1,20}$/.test(base)||!/^[A-Z0-9]{1,20}$/.test(quote)||base===quote||!['BUY','SELL'].includes(side))throw Error('INVALID_MARKET');
 if(!['FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED'].includes(fill.status))throw Error('INCOMPLETE_ORDER');
 let q=units(position.quantity),c=units(position.cost);if(!q&&c)throw Error('INVALID_POSITION');
 const amount=units(fill.quantity),value=units(fill.quoteQuantity);let bf=0n,qf=0n;
 for(const [asset,v] of Object.entries(fill.fees??{})){const fee=units(v);if(asset===base)bf=fee;else if(asset===quote)qf=fee;else if(fee)throw Error('FEE_VALUATION_REQUIRED');}
 let pnl=0n;if(!amount){if(value||bf||qf)throw Error('INVALID_EMPTY_FILL');}
 else if(!value)throw Error('INVALID_FILL');
 else if(side==='BUY'){if(bf>=amount)throw Error('INVALID_FEE');q+=amount-bf;c+=value+qf;}
 else {const sold=amount+bf;if(sold>q||qf>value)throw Error('INSUFFICIENT_POSITION');const allocated=c*sold/q;q-=sold;c-=allocated;pnl=value-qf-allocated;}
 return {quantity:decimal(q),cost:decimal(c),realizedPnl:decimal(pnl),quoteAsset:quote};
}

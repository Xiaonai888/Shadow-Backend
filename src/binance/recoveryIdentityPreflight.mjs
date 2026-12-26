// Pure diagnostic for a trusted exchange response; never releases or submits.
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,19}$/.test(v)?v:Number.isSafeInteger(v)&&v>0?String(v):null;
export function reviewRecoveryIdentity(reservation,order){
 const out=status=>Object.freeze({status,executionAllowed:false,safeToRelease:false});
 if(!reservation||!/^shd_[a-f0-9]{32}$/.test(reservation.id??'')||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reservation.account_id??'')||! /^[A-Z0-9]{2,20}$/.test(reservation.symbol??'')||!['BUY','SELL'].includes(reservation.side)||!['RESERVED','UNKNOWN'].includes(reservation.state))return out('INVALID_RESERVATION');
 if(!order)return out('ORDER_NOT_PROVEN');
 const exchange=id(order.orderId);
 if(!exchange||order.clientOrderId!==reservation.id||order.symbol!==reservation.symbol||order.side!==reservation.side)return out('IDENTITY_MISMATCH');
 if(reservation.exchange_order_id!=null&&id(reservation.exchange_order_id)!==exchange)return out('IDENTITY_MISMATCH');
 return out('IDENTITY_MATCH_ONLY');
}

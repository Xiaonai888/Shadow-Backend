// Offline payload only; never signs or submits.
export function buildDemoLimitExecutionPayload(draft, wireBuilder) {
 const wire=wireBuilder(draft);
 if(wire.type!=='LIMIT'||wire.side!=='BUY'||wire.timeInForce!=='GTC'||wire.newClientOrderId!==draft.id||wire.symbol!==draft.symbol||wire.quantity!==draft.quantity||wire.price!==draft.price) throw Error('WIRE_MISMATCH');
 return Object.freeze({symbol:wire.symbol,side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:wire.quantity,price:wire.price,newClientOrderId:wire.newClientOrderId});
}

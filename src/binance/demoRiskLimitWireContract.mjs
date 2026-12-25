// Offline contract only. No network or execution permission.
export function buildLimitWireContract(draft) {
 if(draft?.status!=='DRAFT_ONLY'||draft.executionAllowed!==false||draft.type!=='LIMIT'||draft.side!=='BUY'||draft.timeInForce!=='GTC'||!/^shd_[a-f0-9]{32}$/.test(draft.id??'')||!/^[A-Z0-9]{2,16}USDT$/.test(draft.symbol??'')) throw Error('INVALID_DRAFT');
 for(const v of [draft.quantity,draft.price]) if(typeof v!=='string'||!/^(0|[1-9]\d{0,15})(\.\d{1,16})?$/.test(v)||!/[1-9]/.test(v)) throw Error('INVALID_DECIMAL');
 return Object.freeze({symbol:draft.symbol,side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:draft.quantity,price:draft.price,newClientOrderId:draft.id});
}

export function riskRuntimeScope(intent) {
 if (!intent || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(intent.accountId ?? '') || !/^shd_[0-9a-f]{32}$/.test(intent.id ?? '') || !/^[A-Z0-9]{2,16}USDT$/.test(intent.symbol ?? '') || !['BUY','SELL'].includes(intent.side) || typeof intent.quantity !== 'string' || !/^\d{1,16}(\.\d{1,16})?$/.test(intent.quantity) || !/[1-9]/.test(intent.quantity)) throw Error('INVALID_RISK_SCOPE');
 return Object.freeze({accountId:intent.accountId,id:intent.id,symbol:intent.symbol,side:intent.side,quantity:intent.quantity});
}

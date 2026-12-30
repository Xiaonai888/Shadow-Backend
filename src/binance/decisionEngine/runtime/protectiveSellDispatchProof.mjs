// Exact decimal strings only; no floating-point coercion.
const id = v => typeof v === 'string' && /^shd_[a-f0-9]{32}$/.test(v);
const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const qty = v => typeof v === 'string' && /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,16})?$/.test(v) && /[1-9]/.test(v);
export function protectiveSellDispatchProof(v) {
 if (!v || !uuid(v.accountId) || !id(v.entryId) || !id(v.exitId) || v.entryId===v.exitId || typeof v.symbol!=='string' || !/^[A-Z0-9]{2,16}USDT$/.test(v.symbol) || !qty(v.quantity) || !['STOP_LOSS','TAKE_PROFIT'].includes(v.trigger) || typeof v.tradeId!=='string' || !/^(0|[1-9][0-9]{0,19})$/.test(v.tradeId) || typeof v.executedAt!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v.executedAt) || !Number.isFinite(Date.parse(v.executedAt))) return null;
 return Object.freeze({accountId:v.accountId,entryId:v.entryId,exitId:v.exitId,symbol:v.symbol,quantity:v.quantity,trigger:v.trigger,tradeId:v.tradeId,executedAt:v.executedAt});
}

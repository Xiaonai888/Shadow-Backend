import {parseDecimal} from '../core/decimal.mjs';
// Read-only projection of a durable, reconciled protection record. No order authorization.
export function validateProtection({record,position,nowMs}) {
 if(record?.mode!=='SPOT_DEMO'||record.status!=='ARMED'||position?.verified!==true||record.accountId!==position.accountId||record.symbol!==position.symbol||! /^[A-Z0-9]{2,16}USDT$/.test(record.symbol)||! /^[a-f0-9-]{36}$/i.test(record.accountId))throw Error('PROTECTION_SCOPE');
 if(!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(position.at)||position.at>nowMs||nowMs-position.at>15000)throw Error('POSITION_STALE');
 const quantity=parseDecimal(record.quantity), owned=parseDecimal(position.ownedBase),stop=parseDecimal(record.stopPrice),target=parseDecimal(record.takeProfitPrice),entry=parseDecimal(record.entryPrice);
 if(quantity<=0n||quantity!==owned||stop<=0n||stop>=entry||target<=entry)throw Error('PROTECTION_MISMATCH');
 return {stop,target};
}

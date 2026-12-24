import { createHash } from 'node:crypto';
export function decisionIdentity({accountId,symbol,interval,candleCloseMs}) {
 if(typeof accountId!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)||! /^[A-Z0-9]{2,16}USDT$/.test(symbol??'')||!Object.hasOwn({'5m':1,'15m':1,'1h':1,'4h':1},interval)||!Number.isSafeInteger(candleCloseMs)||candleCloseMs<0) throw Error('INVALID_DECISION_SCOPE');
 return createHash('sha256').update(JSON.stringify([accountId.toLowerCase(),symbol,interval,candleCloseMs,'BUY'])).digest('hex');
}

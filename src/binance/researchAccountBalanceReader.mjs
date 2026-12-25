import { createHmac } from 'node:crypto';
import { parseDecimal } from './decisionEngine/core/decimal.mjs';

const HOST = 'https://testnet.binance.vision';
const ASSET = /^[A-Z0-9]{1,20}$/;
const MAX_ROWS = 1000;

/** One signed, read-only Spot Testnet account request; no retry or logging.
 * Keep credential material inside the trusted backend. No live host fallback.
 */
export function createResearchAccountBalanceReader({ fetcher = fetch, clock = Date.now } = {}) {
  if (typeof fetcher !== 'function' || typeof clock !== 'function') throw Error('INVALID_BALANCE_READER');
  return async function read(credentials) {
    try {
      const {apiKey,secret} = credentials ?? {};
      if (typeof apiKey!=='string' || !apiKey || typeof secret!=='string' || !secret)
        throw Error('INVALID_CREDENTIALS');
      const at=clock();
      if (!Number.isSafeInteger(at) || at<0) throw Error('INVALID_CLOCK');
      const query=new URLSearchParams({timestamp:String(at),recvWindow:'5000'}).toString();
      const signature=createHmac('sha256',secret).update(query).digest('hex');
      const r=await fetcher(HOST+'/api/v3/account?'+query+'&signature='+signature,{
        method:'GET',headers:{'X-MBX-APIKEY':apiKey},redirect:'error',signal:AbortSignal.timeout(8000)
      });
      if (r?.ok!==true || typeof r.json!=='function') throw Error('BALANCE_UNAVAILABLE');
      const v=await r.json(), end=clock();
      if (!Number.isSafeInteger(end)||end<at||end-at>15000||v?.accountType!=='SPOT'||
          v.canTrade!==true||!Array.isArray(v.balances)||v.balances.length<1||v.balances.length>MAX_ROWS)
        throw Error('BALANCE_UNVERIFIED');
      const seen=new Set(), balances=[];
      for(const row of v.balances) {
        if(typeof row?.asset!=='string'||!ASSET.test(row.asset)||seen.has(row.asset))
          throw Error('INVALID_ASSET');
        seen.add(row.asset);
        const free=parseDecimal(row.free), locked=parseDecimal(row.locked);
        if(free<0n||locked<0n)throw Error('INVALID_BALANCE');
        // Retain zero USDT explicitly; omit other zero balances only.
        if(row.asset==='USDT'||free+locked>0n) {
          if(balances.length>=11)throw Error('ASSET_LIMIT');
          balances.push(Object.freeze({asset:row.asset,free:row.free,locked:row.locked}));
        }
      }
      if(!seen.has('USDT'))throw Error('USDT_BALANCE_MISSING');
      return Object.freeze({at,balances:Object.freeze(balances),researchOnly:true,executionAllowed:false});
    } catch { throw Error('RESEARCH_BALANCE_UNAVAILABLE'); }
  };
}

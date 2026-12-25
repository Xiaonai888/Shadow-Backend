import { classifyMarketHttp } from './marketProbeStatus.mjs';
export function createMarketProbeTransport({fetcher = fetch} = {}) {
  if (typeof fetcher !== 'function') throw Error('INVALID_FETCHER');
  let status = 'NOT_REQUESTED', requests = 0;
  return Object.freeze({
    reset(){status='NOT_REQUESTED';requests=0;},
    snapshot(){return Object.freeze({status,requests,researchOnly:true,executionAllowed:false});},
    async fetch(url, options){
      const u = new URL(url);
      if(u.origin !== 'https://testnet.binance.vision' || u.username || u.password || !['/api/v3/klines','/api/v3/ticker/bookTicker'].includes(u.pathname) || options?.method !== 'GET' || options?.redirect !== 'error') throw Error('INVALID_PROBE_TARGET');
      if(requests >= 2 || (requests && status !== 'HTTP_OK')) throw Error('PROBE_LIMIT');
      requests++;
      try {const response=await fetcher(url,options);status=classifyMarketHttp(response?.status);return response;}
      catch {status='NETWORK_UNAVAILABLE';throw Error('MARKET_NETWORK_UNAVAILABLE');}
    }
  });
}

// Public, read-only diagnostics. Never log response bodies, URLs or exception messages.
export function createProbeDiagnostics(fetcher) {
  const events = [];
  const record = (stage, code, status) => events.push(Object.freeze({stage,code,...(Number.isInteger(status)&&status>=100&&status<=599?{status}:{})}));
  return Object.freeze({
    events: () => events.slice(),
    fetcher: async (url, options) => {
      const target = new URL(url);
      const stage = target.pathname === '/api/v3/klines' ? 'CANDLES' : target.pathname === '/api/v3/ticker/bookTicker' ? 'QUOTE' : 'UNKNOWN';
      if (target.origin !== 'https://testnet.binance.vision' || stage === 'UNKNOWN' || options?.method !== 'GET' || options?.redirect !== 'error') throw Error('PROBE_SCOPE_DENIED');
      let response;
      try { response = await fetcher(url, options); }
      catch (e) { record(stage, ['TimeoutError','AbortError'].includes(e?.name) ? 'TIMEOUT' : 'NETWORK_FAILURE'); throw e; }
      if (response?.ok !== true) { record(stage,'HTTP_FAILURE',response?.status); return response; }
      record(stage,'HTTP_OK',response.status);
      return {ok:true, json:async()=>{try { const data=await response.json(); record(stage,'JSON_OK'); return data; } catch(e){record(stage,'INVALID_JSON');throw e;}}};
    }
  });
}
export function classifyProbeFailure(events) {
  const last=events.at(-1);
  if (!last) return 'PROBE_SETUP_OR_SCOPE_FAILURE';
  if (['TIMEOUT','NETWORK_FAILURE','HTTP_FAILURE','INVALID_JSON'].includes(last.code)) return `${last.stage}_${last.code}`;
  if (last.stage==='CANDLES') return 'CANDLE_VALIDATION_OR_BOUNDARY_FAILURE';
  return 'QUOTE_OR_MARKET_READINESS_FAILURE';
}

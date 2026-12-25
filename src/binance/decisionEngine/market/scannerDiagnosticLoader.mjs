import {createMarketDataAdapter} from './marketDataAdapter.mjs';
import {createMarketProbeTransport} from './marketProbeTransport.mjs';
export function createScannerDiagnosticLoader({fetcher=fetch,clock=Date.now,enabled=()=>false,record=()=>{}}={}) {
 if(typeof enabled!=='function'||typeof record!=='function') throw Error('INVALID_DIAGNOSTIC_LOADER');
 return Object.freeze({async load(scope){
  if(enabled()!==true) throw Error('SCANNER_DISABLED');
  const transport=createMarketProbeTransport({fetcher:async(...args)=>{if(enabled()!==true)throw Error('SCANNER_STOPPED');return fetcher(...args);}});
  const adapter=createMarketDataAdapter({fetcher:transport.fetch,clock});
  let status='INVALID_MARKET_DATA';
  try {const packet=await adapter.load(scope);if(enabled()!==true)throw Error('SCANNER_STOPPED');status='MARKET_DATA_VALID';return packet;}
  catch {const s=transport.snapshot().status;status=enabled()!==true?'STOPPED':s==='HTTP_OK'?'INVALID_MARKET_DATA':s==='NOT_REQUESTED'?'INVALID_SCOPE':s;throw Error('TESTNET_MARKET_UNAVAILABLE');}
  finally {try{record({symbol:scope?.symbol,status,requests:transport.snapshot().requests});}catch{/* diagnostics cannot alter scan */}}
 }});
}

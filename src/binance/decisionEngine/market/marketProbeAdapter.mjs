import {createMarketDataAdapter} from './marketDataAdapter.mjs';
import {createMarketProbeTransport} from './marketProbeTransport.mjs';
export function createMarketProbeAdapter({fetcher=fetch,clock=Date.now,enabled=()=>false}={}) {
  const transport=createMarketProbeTransport({fetcher});
  const adapter=createMarketDataAdapter({fetcher:transport.fetch,clock});
  let busy=false;
  return Object.freeze({async inspect(scope){
    const result=(status,requests=0)=>Object.freeze({status,requests,researchOnly:true,executionAllowed:false});
    if(enabled()!==true)return result('DISABLED');
    if(busy)return result('BUSY');
    busy=true;transport.reset();
    try {await adapter.load(scope);return result(enabled()===true?'MARKET_DATA_VALID':'STOPPED',transport.snapshot().requests);}
    catch {const {status,requests}=transport.snapshot();return result(enabled()!==true?'STOPPED':status==='HTTP_OK'?'INVALID_MARKET_DATA':status==='NOT_REQUESTED'?'INVALID_SCOPE':status,requests);}
    finally{busy=false;}
  }});
}

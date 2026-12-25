import {verifySpotTestnetMarket} from './binance-testnet-market-check.mjs';
import {createProbeDiagnostics,classifyProbeFailure} from './binance-market-probe-diagnostics.mjs';
const diagnostics=createProbeDiagnostics(globalThis.fetch);
try {
  const result=await verifySpotTestnetMarket({fetcher:diagnostics.fetcher});
  console.log(JSON.stringify({...result,diagnostics:diagnostics.events()}));
} catch {
  const events=diagnostics.events();
  const blocked=events.some(event=>event.code==='HTTP_FAILURE' && event.status===451);
  console.error(JSON.stringify({status:blocked?'PUBLIC_TESTNET_MARKET_BLOCKED':'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:classifyProbeFailure(events),diagnostics:events,researchOnly:true,executionAllowed:false}));
  process.exitCode=blocked?45:1;
}

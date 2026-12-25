import {createDemoProtectionHostLifecycle} from './demoProtectionHostLifecycle.mjs';
import {createDemoProtectionHostAssembly} from './demoProtectionHostAssembly.mjs';
import {createDemoMarketData} from './demoMarketData.mjs';

// Construct once at server startup, using the existing service-role client.
// Explicit invocation only; never accepts request-owned flags or quotes.
export function createDemoProtectionHostComposition({client,authorize,env=process.env,fetcher=globalThis.fetch,clock=Date.now}={}) {
 if(typeof client?.schema!=='function'||typeof authorize!=='function'||typeof fetcher!=='function'||typeof clock!=='function') throw Error('INVALID_PROTECTION_DEPENDENCIES');
 return createDemoProtectionHostLifecycle({env,createHost(config){
  const quoteFor=createDemoMarketData({fetcher,clock});
  return createDemoProtectionHostAssembly({client,authorize,quoteFor,clock,...config});
 }});
}

import {createDemoProtectionHostComposition} from './demoProtectionHostComposition.mjs';
import {mountDemoProtectionPreview} from './demoProtectionPreviewMount.mjs';
const mounted=new WeakSet();
// Invoke once after existing owner/session middleware. No automatic invocation.
export function wireDemoProtectionServer({router,gate,limiter,client,authorize,verifyPin,resolveActiveAccount,env=process.env,fetcher=globalThis.fetch,clock=Date.now}={}){
 if(typeof router?.post!=='function'||[gate,limiter,authorize,verifyPin,resolveActiveAccount].some(f=>typeof f!=='function')||typeof client?.schema!=='function')throw Error('INVALID_PROTECTION_WIRING');
 if(mounted.has(router))throw Error('PROTECTION_ALREADY_MOUNTED');
 const enabled=()=>env.SHADOW_BINANCE_DEMO_ENABLED==='true'&&env.BINANCE_DEMO_PROTECTION_PREVIEW==='true';
 let host;
 const getHost=()=>host??=createDemoProtectionHostComposition({client,env,fetcher,clock,authorize:async scope=>{
  if(!enabled())return false;
  const active=await resolveActiveAccount();
  return enabled()&&typeof active?.id==='string'&&active.id.toLowerCase()===scope.accountId;
 }});
 mountDemoProtectionPreview({router,gate,limiter,authorize,verifyPin,host:getHost,enabled});
 mounted.add(router);
 return Object.freeze({close(){host?.close();}});
}

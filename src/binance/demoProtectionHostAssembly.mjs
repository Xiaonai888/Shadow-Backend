import {createDemoProtectionUnifiedAssembly} from './demoProtectionUnifiedAssembly.mjs';
import {createDemoProtectionHostBridge} from './demoProtectionHostBridge.mjs';
export function createDemoProtectionHostAssembly({client,quoteFor,authorize,enabled=()=>false,clock=Date.now,trailingBps,trailingEnabled=false}={}) {
 const runtime=createDemoProtectionUnifiedAssembly({client,quoteFor,enabled,clock,trailingBps});
 return createDemoProtectionHostBridge({runtime,authorize,enabled,trailingEnabled});
}

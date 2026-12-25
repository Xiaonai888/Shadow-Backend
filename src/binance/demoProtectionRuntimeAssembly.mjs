import {createDemoProtectionDurableReader} from './demoProtectionDurableReader.mjs';
import {createDemoProtectionMonitor} from './demoProtectionMonitor.mjs';
import {createDemoProtectionRuntimeGate} from './demoProtectionRuntimeGate.mjs';
export function createDemoProtectionRuntime({client,quoteFor,enabled=()=>false,clock=Date.now}={}) {
 const reader=createDemoProtectionDurableReader(client,{clock});
 const monitor=createDemoProtectionMonitor({reader,quoteFor,enabled,clock});
 const gate=createDemoProtectionRuntimeGate({enabled,clock});
 return Object.freeze({inspect:scope=>gate.run(()=>monitor.inspect(scope))});
}

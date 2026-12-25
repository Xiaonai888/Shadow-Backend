import {createDemoProtectionDurableReader} from './demoProtectionDurableReader.mjs';
import {createDemoProtectionMonitor} from './demoProtectionMonitor.mjs';
import {createDemoTrailingPreviewStore} from './demoTrailingPreviewStore.mjs';
import {createDemoTrailingPreview} from './demoTrailingPreview.mjs';
import {createDemoProtectionUnifiedRuntime} from './demoProtectionUnifiedRuntime.mjs';
export function createDemoProtectionUnifiedAssembly({client,quoteFor,enabled=()=>false,clock=Date.now,trailingBps}={}){
 const reader=createDemoProtectionDurableReader(client,{clock});
 const fixed=createDemoProtectionMonitor({reader,quoteFor,enabled,clock});
 const trailing=createDemoTrailingPreview({reader,store:createDemoTrailingPreviewStore(client),quoteFor,enabled,clock,trailingBps});
 return createDemoProtectionUnifiedRuntime({fixed,trailing,enabled,clock});
}

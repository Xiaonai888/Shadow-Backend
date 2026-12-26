import {createTimeoutRuntimeBridge} from './demoTimeoutRuntimeBridge.mjs';
import {createStagingTimeoutRecovery} from './demoStagingTimeoutRecovery.mjs';
import {createDurableStagingRuntime} from './demoDurableStagingRuntime.mjs';
import {createDurablePendingReader} from './demoDurablePendingReader.mjs';
// Trusted isolated staging dependencies only; no route or scheduler registration.
export function createTimeoutStagingAssembly({accountId,client,query,coordinator,enabled=()=>false}){
 const inspector=createStagingTimeoutRecovery({accountId,query,enabled});
 const runtime=createDurableStagingRuntime({pending:createDurablePendingReader(client),coordinator,enabled});
 return Object.freeze({run:createTimeoutRuntimeBridge({runtime,inspector,enabled}),inspect:inspector.inspect});
}

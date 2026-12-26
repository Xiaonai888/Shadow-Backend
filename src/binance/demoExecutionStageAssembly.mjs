import {createExecutionAtomicFence} from './demoExecutionAtomicFence.mjs';
import {createExecutionStageRuntime} from './demoExecutionStageRuntime.mjs';
// Explicit isolated staging only; no server or scheduler registration.
export function createExecutionStageAssembly({client,review,isolatedStaging=()=>false,enabled=()=>false}) {
 if(typeof review!=='function')throw Error('INVALID_REVIEW');
 const active=()=>isolatedStaging()===true&&enabled()===true;
 return createExecutionStageRuntime({fence:createExecutionAtomicFence({client,enabled:active}),review,enabled:active});
}

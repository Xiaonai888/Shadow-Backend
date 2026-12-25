import {assembleDemoResearchWorker} from './demoResearchWorkerAssembly.mjs';
import {createDemoPreviewHostHandler} from './demoPreviewHostHandler.mjs';
// Construct once at server startup, never per request. Existing rate limiter must remain.
export function assembleDemoResearchWorkerHandler(options){
 return createDemoPreviewHostHandler(assembleDemoResearchWorker(options));
}

import {createResearchRuntimeAssembly} from './researchRuntimeAssembly.mjs';
import {createQuoteBoundResearchAdapter} from './quoteBoundResearchAdapter.mjs';
import {normalizeResearchBatchScope} from './researchBatchScope.mjs';
import {sanitizeResearchBatchReport} from './researchBatchReport.mjs';
// Backend-only composition. Providers must be trusted, never request bodies.
export function createQuoteBoundBatchRuntime({dataFor,marketFor,scopeFor,decisionScopeFor,enabled=()=>false,clock=Date.now}={}){
 if(typeof scopeFor!=='function'||typeof decisionScopeFor!=='function'||typeof enabled!=='function')throw Error('INVALID_RUNTIME');
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 const researchFor=createQuoteBoundResearchAdapter({scopeFor:decisionScopeFor,enabled:active});
 const runtime=createResearchRuntimeAssembly({dataFor,marketFor,researchFor,enabled:active,clock,scopeFor:async()=>normalizeResearchBatchScope(await scopeFor())});
 let busy=false;
 const deny=status=>Object.freeze({status,researchOnly:true,executionAllowed:false});
 return Object.freeze({async preview(){if(!active())return deny('DISABLED');if(busy)return deny('BUSY');busy=true;try{const report=await runtime.preview();return active()?sanitizeResearchBatchReport(report):deny('DISABLED');}catch{return deny('PREVIEW_UNAVAILABLE');}finally{busy=false;}}});
}

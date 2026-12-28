import {sharedRuntimeEvent,safeDiagnosticCode} from './promotionDiagnosticsSharedScope.service.js';
export function observeSharedLink(store,runtime){
 const emit=(status,code,reason)=>sharedRuntimeEvent(runtime,'link_v11',status,code,reason,'sharedPromotionPublisherStore.service.js','linkNext');
 return {...store,async linkNext(...args){try{const r=await store.linkNext(...args);if(r?.state==='linked')emit('success','LINK_CREATED','LINKED');else if(r?.state==='skipped')emit('skipped','LINK_SKIPPED',['account_unavailable','unsupported_topic','ineligible','duplicate'].includes(r.reason)?r.reason:'UNKNOWN');return r;}catch(e){emit('failed','LINK_FAILED',safeDiagnosticCode(e?.code,'UNKNOWN'));throw e;}}};
}

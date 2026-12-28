import {sharedRuntimeEvent,safeDiagnosticCode} from './promotionDiagnosticsSharedScope.service.js';
export function observeSharedDispatch(store,runtime){
 const emit=(status,code,reason,fn)=>sharedRuntimeEvent(runtime,'dispatch_v10',status,code,reason,'sharedPromotionDispatchStore.service.js',fn);
 return {...store,async stage(...args){try{const r=await store.stage(...args);if(r?.state==='staged')emit(r.added===0?'skipped':'success','DISPATCH_STAGED',r.added===0?'ZERO_TARGETS':'TARGETS_ADDED','stage');return r;}catch(e){emit('failed','DISPATCH_FAILED',safeDiagnosticCode(e?.code,'UNKNOWN'),'stage');throw e;}},async ready(...args){try{return await store.ready(...args);}catch(e){emit('failed','DISPATCH_READY_FAILED',safeDiagnosticCode(e?.code,'UNKNOWN'),'ready');throw e;}}};
}

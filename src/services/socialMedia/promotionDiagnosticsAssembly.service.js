import {observeSelectionStore} from './promotionDiagnosticsSelectionStoreAdapter.service.js';
import {createSharedPromotionSelectionBridge} from './sharedPromotionSelectionBridge.service.js';
import {createPromotionDiagnosticsRuntime} from './promotionDiagnosticsRuntime.service.js';
import {createPromotionDiagnosticsAdmin} from './promotionDiagnosticsAdmin.service.js';
import {createDiagnosticsLifecycle} from './promotionDiagnosticsLifecycle.service.js';
import {observeSharedDispatch} from './promotionDiagnosticsDispatch.service.js';
import {observeSharedLink} from './promotionDiagnosticsLink.service.js';
import {observeSharedWorker} from './promotionDiagnosticsWorker.service.js';
export function createPromotionDiagnosticsAssembly({db,clock=Date.now,onError=()=>{}}){
 const runtime=createPromotionDiagnosticsRuntime({db,clock,onError});
 const admin=createPromotionDiagnosticsAdmin({db,runtime,clock});
 const lifecycle=createDiagnosticsLifecycle({runtime,admin,onError});
 return {runtime,admin,lifecycle,selectionBridge:options=>createSharedPromotionSelectionBridge({...options,store:observeSelectionStore(options.store,runtime),diagnostics:runtime}),dispatchStore:store=>observeSharedDispatch(store,runtime),publisherStore:store=>observeSharedWorker(observeSharedLink(store,runtime),runtime)};
}

import {observePromotionSelection} from './promotionDiagnosticsSelection.service.js';
// Wrap the existing selection store; preserve its return value and exception.
export function observeSelectionStore(store,runtime){
 return {...store,async stage(job,...args){
  const trace=observePromotionSelection({runtime,job});
  trace.entered();
  try{const result=await store.stage(job,...args);trace.result(result?.state);return result;}catch(error){trace.failed(error);throw error;}
 }};
}

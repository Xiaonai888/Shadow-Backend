import {createPromotionDiagnosticsBuffer} from './promotionDiagnosticsBuffer.service.js';
import {createPromotionDiagnosticsStore} from './promotionDiagnosticsStore.service.js';
import {diagnosticsActive} from './promotionDiagnosticsConfig.service.js';
export function createPromotionDiagnosticsRuntime({db,clock=Date.now,onError=()=>{}}){
 const store=createPromotionDiagnosticsStore(db), buffer=createPromotionDiagnosticsBuffer({writeBatch:store.writeBatch,clock});
 let settings=null, pending=null, generation=0;
 const warn=()=>{try{onError('DIAGNOSTICS_SETTINGS_READ_FAILED')}catch{}};
 function apply(value){generation++;settings=value;buffer.setSettings(value);}
 async function refresh(){if(pending)return pending;const version=generation;pending=Promise.resolve().then(store.readSettings).then(value=>{if(version===generation)apply(value);return true;},()=>{if(version===generation)apply(null);warn();return false;}).finally(()=>{pending=null});return pending;}
 return {refresh,apply,active:()=>diagnosticsActive(settings,clock()),record:buffer.record,flush:buffer.flush,stop(){generation++;settings=null;return buffer.stop();}};
}

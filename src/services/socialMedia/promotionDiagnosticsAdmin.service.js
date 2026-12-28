import {diagnosticsSnapshot} from './promotionDiagnosticsSnapshot.service.js';
export function createPromotionDiagnosticsAdmin({db,runtime,clock=Date.now}){
 let cached=null, pending=null, revision=0;
 async function rpc(name,args={}){const r=await db.rpc(name,args);if(r.error)throw Error('DIAGNOSTICS_STORAGE_FAILED');return r.data;}
 async function snapshot({refresh=false}={}){if(!refresh&&cached&&clock()<cached.until)return cached.value;if(pending)return pending;const v=revision;const task=rpc('promotion_diagnostics_read_v3',{p_offset:0,p_limit:100}).then(diagnosticsSnapshot).then(value=>{if(v===revision)cached={value,until:Math.min(clock()+300000,value.settings.enabled?Date.parse(value.settings.expiresAt)||clock():Infinity)};return value;});pending=task;try{return await task}finally{if(pending===task)pending=null;}}
 return {snapshot,async setEnabled(enabled){if(typeof enabled!=='boolean')throw Error('DIAGNOSTICS_INVALID_SETTING');const settings=await rpc('promotion_diagnostics_set_v1',{p_enabled:enabled});revision++;cached=null;pending=null;runtime?.apply(settings);return {ok:true,settings};},async cleanup(){const removed=await rpc('promotion_diagnostics_cleanup_v3');revision++;cached=null;pending=null;return removed;}};
}

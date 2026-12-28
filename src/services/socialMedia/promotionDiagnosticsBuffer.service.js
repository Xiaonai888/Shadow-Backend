import {randomUUID} from 'node:crypto';
import {diagnosticEvent} from './promotionDiagnosticsEvent.service.js';
import {diagnosticsActive,DIAGNOSTICS_LIMITS as L} from './promotionDiagnosticsConfig.service.js';
export function createPromotionDiagnosticsBuffer({writeBatch,clock=Date.now}={}) {
  if(typeof writeBatch!=='function') throw new TypeError('writeBatch required');
  let settings=null, groups=new Map(), overflow=0, inflight=null, timer=null, retry=null;
  function record(input) {
    try {
      if(!diagnosticsActive(settings,clock())) return false;
      const event=diagnosticEvent(input,clock()); if(!event)return false;
      const existing=groups.get(event.key);
      if(existing){existing.count++;existing.last=event;return true;}
      if(groups.size>=L.groups){overflow++;return false;}
      groups.set(event.key,{key:event.key,count:1,first:event,last:event});return true;
    } catch {return false;}
  }
  async function flush(){
    if(inflight)return inflight;
    if(!retry&&!groups.size&&!overflow&&!retry)return true;
    if(!retry){retry={batchId:randomUUID(),createdAt:new Date(clock()).toISOString(),groups:[...groups.values()],overflow};groups=new Map();overflow=0;}
    const batch=retry;
    inflight=Promise.resolve().then(()=>writeBatch(batch)).then(()=>{retry=null;return true;},()=>false).finally(()=>{inflight=null;});return inflight;
  }
  return {record,flush,setSettings(value){settings=value;if(diagnosticsActive(settings,clock())&&!timer){timer=setInterval(()=>{void flush();if(!diagnosticsActive(settings,clock())&&!groups.size&&!overflow&&!retry){clearInterval(timer);timer=null;}},L.flushMs);timer.unref?.();}else if(!diagnosticsActive(settings,clock()))void flush();},stop(){if(timer)clearInterval(timer);timer=null;settings=null;return (async()=>{if(!await flush())return false;return flush();})();}};
}

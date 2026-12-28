import {diagnosticEvent} from './promotionDiagnosticsEvent.service.js';
import {diagnosticsActive,DIAGNOSTICS_LIMITS as L} from './promotionDiagnosticsConfig.service.js';
export function createPromotionDiagnosticsBuffer({writeBatch,clock=Date.now}={}) {
  if(typeof writeBatch!=='function') throw new TypeError('writeBatch required');
  let settings=null, groups=new Map(), overflow=0, inflight=null, timer=null;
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
    if(!groups.size&&!overflow)return true;
    const batch={groups:[...groups.values()],overflow}; groups=new Map();overflow=0;
    inflight=Promise.resolve().then(()=>writeBatch(batch)).then(()=>true,()=>{
      overflow+=batch.overflow;
      for(const old of batch.groups){const current=groups.get(old.key);if(current){current.count+=old.count;current.first=old.first;}else if(groups.size<L.groups)groups.set(old.key,old);else overflow+=old.count;}
      return false;
    }).finally(()=>{inflight=null;});return inflight;
  }
  return {record,flush,setSettings(value){settings=value;if(diagnosticsActive(settings,clock())&&!timer){timer=setInterval(()=>{void flush();if(!diagnosticsActive(settings,clock())&&!groups.size&&!overflow){clearInterval(timer);timer=null;}},L.flushMs);timer.unref?.();}else if(!diagnosticsActive(settings,clock()))void flush();},stop(){if(timer)clearInterval(timer);timer=null;settings=null;return flush();}};
}

import {randomUUID} from 'node:crypto';
import {diagnosticEvent} from './promotionDiagnosticsEvent.service.js';
import {diagnosticsActive,DIAGNOSTICS_LIMITS as L} from './promotionDiagnosticsConfig.service.js';
export function createPromotionDiagnosticsBuffer({writeBatch,clock=Date.now}={}) {
  if(typeof writeBatch!=='function') throw new TypeError('writeBatch required');
  let settings=null, groups=new Map(), overflow=0, counters=new Map(), traces=[], inflight=null, timer=null, retry=null;
  function record(input) {
    try {
      if(!diagnosticsActive(settings,clock())) return false;
      const event=diagnosticEvent(input,clock()); if(!event)return false;
      const ck=JSON.stringify([event.stage,event.status]);
      if(counters.has(ck)||counters.size<200){const c=counters.get(ck)||{stage:event.stage,status:event.status,count:0};c.count++;counters.set(ck,c);}else overflow++;
      if(event.traceId){if(traces.length<300)traces.push(event);else overflow++;}
      if(event.status==='success')return true;
      const existing=groups.get(event.key);
      if(existing){existing.count++;existing.last=event;if(event.jobId&&!existing.samples.some(v=>v.jobId===event.jobId)){existing.samples.push(event);if(existing.samples.length>3)existing.samples.shift();}return true;}
      if(groups.size>=L.groups){overflow++;return false;}
      groups.set(event.key,{key:event.key,count:1,first:event,last:event,samples:[event]});return true;
    } catch {return false;}
  }
  async function flush(){
    if(inflight)return inflight;
    if(!retry&&!groups.size&&!overflow&&!counters.size&&!traces.length)return true;
    if(!retry){retry={batchId:randomUUID(),createdAt:new Date(clock()).toISOString(),groups:[...groups.values()],overflow,counters:[...counters.values()],traces};groups=new Map();overflow=0;counters=new Map();traces=[];}
    const batch=retry;
    inflight=Promise.resolve().then(()=>writeBatch(batch)).then(()=>{retry=null;return true;},()=>false).finally(()=>{inflight=null;});return inflight;
  }
  return {record,flush,setSettings(value){settings=value;if(diagnosticsActive(settings,clock())&&!timer){timer=setInterval(()=>{void flush();if(!diagnosticsActive(settings,clock())&&!groups.size&&!overflow&&!counters.size&&!traces.length&&!retry&&!inflight){clearInterval(timer);timer=null;}},L.flushMs);timer.unref?.();}else if(!diagnosticsActive(settings,clock()))void flush();},stop(){if(timer)clearInterval(timer);timer=null;settings=null;return (async()=>{if(!await flush())return false;return flush();})();}};
}

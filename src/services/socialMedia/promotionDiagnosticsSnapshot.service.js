export function diagnosticsSnapshot(raw){
 if(!raw || !Array.isArray(raw.groups)||raw.groups.length>100||typeof raw.settings?.enabled!=='boolean')throw Error('DIAGNOSTICS_RESPONSE_INVALID');
 const stages=new Map(), groups=[];
 const traces=Array.isArray(raw.traces)?raw.traces:[];
 for(const c of raw.counters||[])stages.set(JSON.stringify([c.stage,c.status]),{stage:c.stage,status:c.status,count:Number(c.count)});
 for(const row of raw.groups){const e=row.last_event||{}, n=Number(row.occurrences);if(!Number.isSafeInteger(n)||n<1)throw Error('DIAGNOSTICS_COUNT_INVALID');
 const k=JSON.stringify([e.stage,e.status]);const s=stages.get(k)||{stage:e.stage,status:e.status,count:0};if(!Array.isArray(raw.counters)){s.count+=n;stages.set(k,s);}
 if(e.status==='success')continue;
 const samples=[...(row.sample_events||[]),row.first_event,row.last_event].filter((v,i,a)=>v&&a.findIndex(x=>x&&(x.jobId||x.traceId||JSON.stringify(x))===(v.jobId||v.traceId||JSON.stringify(v)))===i).slice(0,3).map(v=>({traceId:v.traceId,jobId:v.jobId,language:v.language,page:v.destinationId,status:v.status,steps:(traces.filter(t=>t.traceId===v.traceId&&v.traceId).length?traces.filter(t=>t.traceId===v.traceId&&v.traceId):[v]).map(t=>({stage:t.stage,status:t.status,code:t.code,sourceFile:t.file,functionName:t.function,at:t.at}))}));
 groups.push({id:row.key,stage:e.stage,code:e.code,reason:e.reason,sourceFile:e.file,functionName:e.function,firstSeen:row.first_seen,lastSeen:row.last_seen,occurrences:n,pages:[...new Set(samples.map(s=>s.page).filter(Boolean))],languages:[...new Set(samples.map(s=>s.language).filter(Boolean))],samples});}
 return {ok:true,settings:raw.settings,groups,traces:traces.map(t=>({traceId:t.traceId,jobId:t.jobId,language:t.language,page:t.destinationId,stage:t.stage,status:t.status,code:t.code,reason:t.reason,sourceFile:t.file,functionName:t.function,at:t.at})),stages:[...stages.values()],summary:{uniqueErrors:groups.filter(g=>g.samples.some(s=>s.status==='failed')).length,overflow:Number(raw.overflow||0)}};
}

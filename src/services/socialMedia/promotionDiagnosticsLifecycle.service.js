// Call start once from the existing server lifecycle, not from a publishing job.
export function createDiagnosticsLifecycle({runtime,admin,onError=()=>{},refreshMs=300000,cleanupMs=86400000}){
 let timers=[],started=false, pending=null;
 const report=()=>{try{onError('DIAGNOSTICS_MAINTENANCE_FAILED')}catch{}};
 const safe=async fn=>{try{return await fn()}catch{report();return false}};
 function refresh(){return safe(()=>runtime.refresh())}
 function cleanup(){if(!pending)pending=safe(()=>admin.cleanup()).finally(()=>{pending=null});return pending;}
 return {start(){if(started)return;started=true;void refresh();void cleanup();for(const [fn,ms] of [[refresh,refreshMs],[cleanup,cleanupMs]]){const t=setInterval(fn,ms);t.unref?.();timers.push(t)}},async stop(){started=false;timers.forEach(clearInterval);timers=[];return safe(()=>runtime.stop())}};
}

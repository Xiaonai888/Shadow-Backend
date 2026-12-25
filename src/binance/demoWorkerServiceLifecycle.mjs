// Explicit service lifecycle. No automatic listeners or process exit.
export function createDemoWorkerServiceLifecycle({startup,signals=process,onFailure=()=>{}}={}){
 if(!['start','close','revoke','status'].every(k=>typeof startup?.[k]==='function')||!['on','removeListener'].every(k=>typeof signals?.[k]==='function'))throw Error('INVALID_SERVICE');
 let started=false,closing,attached=false;
 const stop=()=>{close().catch(()=>{try{onFailure('WORKER_CLOSE_FAILED');}catch{}});};
 function detach(){if(attached){signals.removeListener('SIGTERM',stop);signals.removeListener('SIGINT',stop);attached=false;}}
 function close(){if(!closing){detach();try{startup.revoke();}catch{}closing=Promise.resolve().then(()=>startup.close());}return closing;}
 return Object.freeze({async start(){if(started||closing)return false;started=true;try{const ok=await startup.start();if(closing){await closing;return false;}if(ok!==true){await close();return false;}attached=true;signals.on('SIGTERM',stop);signals.on('SIGINT',stop);return true;}catch{await close();return false;}},close,status:startup.status});
}

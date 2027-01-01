import {createContentRuntime} from './runtime.js';
import {checkContentReadiness} from './readiness.js';
import {createWorkerLifecycle} from './workerLifecycle.js';

const WORKER_FLAGS=Object.freeze([
  'ADMIN_AI_CONTENT_RESERVATION_WORKER_ENABLED',
  'ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED',
  'ADMIN_AI_CONTENT_AUTO_GENERATION_WORKER_ENABLED',
]);

// Constructing a bootstrap never starts a worker or touches a provider.
// The parent server explicitly calls start() after listen; all flags default OFF.
export function createContentBootstrap(options={}) {
  const env=options.env??process.env;
  const runtimeFactory=options.createRuntime??createContentRuntime;
  const readiness=options.checkReadiness??checkContentReadiness;
  const lifecycleFactory=options.createLifecycle??createWorkerLifecycle;
  const report=typeof options.onError==='function'?options.onError:()=>{};
  let runtime=null, lifecycle=null, pending=null, epoch=0;
  const masterEnabled=()=>env.ADMIN_AI_CONTENT_ENABLED==='true';
  const workersRequested=()=>WORKER_FLAGS.some(name=>env[name]==='true');
  function safeReport(code){try{report(code)}catch{}}
  function stop(){
    epoch++;
    const active=lifecycle;
    lifecycle=null;
    runtime=null;
    try{active?.stop()}catch{safeReport('AIC_WORKER_STOP_FAILED')}
  }
  async function start(){
    if(!masterEnabled()){
      stop();
      return false;
    }
    if(runtime)return true;
    if(pending)return pending;
    const ticket=epoch;
    const attempt=(async()=>{
      let candidateLifecycle=null;
      try {
        const result=await readiness({...options,env});
        if(result?.ready!==true||ticket!==epoch||!masterEnabled())return false;
        // Never bring up a publish-capable worker without a credential resolver.
        if(env.ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED==='true'
            && typeof options.decryptToken!=='function'){
          safeReport('AIC_PUBLISH_CREDENTIALS_NOT_READY');
          return false;
        }
        const candidate=runtimeFactory({...options,env});
        if(!candidate||!candidate.service||!['publishTick','reservationTick','autoGenerationTick','tick']
          .every(name=>typeof candidate[name]==='function'))throw Error('AIC_RUNTIME_INVALID');
        if(ticket!==epoch||!masterEnabled())return false;
        if(workersRequested()){
          candidateLifecycle=lifecycleFactory({runtime:candidate,env,onError:safeReport,
            ...(options.timers?{timers:options.timers}:{})});
          if(typeof candidateLifecycle?.start!=='function'||typeof candidateLifecycle?.stop!=='function'
              ||candidateLifecycle.start()!==true)throw Error('AIC_WORKER_START_FAILED');
        }
        if(ticket!==epoch||!masterEnabled()){
          candidateLifecycle?.stop();
          return false;
        }
        runtime=candidate;
        lifecycle=candidateLifecycle;
        return true;
      }catch{
        try{candidateLifecycle?.stop?.()}catch{}
        safeReport('AIC_BOOTSTRAP_FAILED');
        return false;
      }
    })();
    pending=attempt;
    try{return await attempt}finally{if(pending===attempt)pending=null}
  }
  const delegated=name=>async()=>masterEnabled()&&runtime
    ?runtime[name]():{skipped:true};
  return Object.freeze({
    start,stop,
    getService:()=>masterEnabled()?runtime?.service??null:null,
    isReady:()=>masterEnabled()&&runtime!==null,
    publishTick:delegated('publishTick'),
    reservationTick:delegated('reservationTick'),
    autoGenerationTick:delegated('autoGenerationTick'),
    tick:async()=>masterEnabled()&&runtime?runtime.tick():{skipped:true,archived:0},
  });
}

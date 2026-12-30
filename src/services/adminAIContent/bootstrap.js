import {createContentRuntime} from './runtime.js';
import {checkContentReadiness} from './readiness.js';
export function createContentBootstrap(options={}){
 const env=options.env??process.env;let runtime=null,pending=null,epoch=0;
 return Object.freeze({async start(){if(env.ADMIN_AI_CONTENT_ENABLED!=='true')return false;if(runtime)return true;if(pending)return pending;const current=epoch;pending=(async()=>{const result=await checkContentReadiness({...options,env});if(!result.ready||current!==epoch||env.ADMIN_AI_CONTENT_ENABLED!=='true')return false;runtime=createContentRuntime({...options,env});return true})().catch(()=>false).finally(()=>{pending=null});return pending},stop(){epoch++;runtime=null},getService(){return env.ADMIN_AI_CONTENT_ENABLED==='true'?runtime?.service??null:null},async tick(){return env.ADMIN_AI_CONTENT_ENABLED==='true'&&runtime?runtime.tick():{skipped:true,archived:0}}});
}

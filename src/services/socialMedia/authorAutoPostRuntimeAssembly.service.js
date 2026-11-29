import {createAuthorAutoPostWorkerAssembly} from './authorAutoPostWorkerAssembly.service.js'
import {createAuthorAutoPostConsentIntegration} from './authorAutoPostConsentIntegration.service.js'
import {createAuthorAutoPostSchedulerStore} from './authorAutoPostSchedulerStore.service.js'
import {createAuthorAutoPostScheduler} from './authorAutoPostScheduler.service.js'
import {createAuthorAutoPostMaintenance} from './authorAutoPostMaintenance.service.js'
import {createAuthorAutoPostRefreshIntegration} from './authorAutoPostRefreshIntegration.service.js'
import {createAuthorAutoPostRuntime} from './authorAutoPostRuntime.service.js'

export function createAuthorAutoPostRuntimeAssembly({db,plainText,providers,refreshProviders=null,admit,env=process.env,fetchImpl=globalThis.fetch,onError=()=>{},clock=Date.now,schedule=setTimeout,cancel=clearTimeout}={}){
 if(typeof db?.rpc!=='function'||typeof admit!=='function'||typeof onError!=='function')throw new TypeError('AUTHOR_AUTO_POST_RUNTIME_ASSEMBLY_DEPENDENCIES')
 const {store,consent}=createAuthorAutoPostConsentIntegration({db,env,fetchImpl,clock})
 const worker=createAuthorAutoPostWorkerAssembly({db,plainText,providers,consent,env,fetchImpl})
 const scheduler=createAuthorAutoPostScheduler({store:createAuthorAutoPostSchedulerStore({db}),env,admit,onError,clock})
 const maintenance=createAuthorAutoPostMaintenance({scheduler,consentStore:store,worker,admit,clock,onError})
 const refresh=refreshProviders?createAuthorAutoPostRefreshIntegration({db,threads:refreshProviders.threads,tiktok:refreshProviders.tiktok,env,onError}):null
 const runtime=createAuthorAutoPostRuntime({worker:maintenance,refresh,env,admit,onError,clock,schedule,cancel})
 return {...runtime,enqueue:worker.enqueue,consent}
}

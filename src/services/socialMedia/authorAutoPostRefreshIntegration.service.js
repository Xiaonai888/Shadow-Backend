import {createAuthorAutoPostRefreshStore} from './authorAutoPostRefreshStore.service.js'
import {createAuthorAutoPostRefreshProviders} from './authorAutoPostRefreshProviders.service.js'
import {createAuthorAutoPostRefreshWorker} from './authorAutoPostRefreshWorker.service.js'
import {createAuthorAutoPostTokenVault} from './authorAutoPostTokenVault.service.js'

export function createAuthorAutoPostRefreshIntegration({db,threads,tiktok,env=process.env,onError=()=>{}}={}){
 if(![threads?.refreshUserToken,threads?.verifyAccount,tiktok?.refresh,onError].every(fn=>typeof fn==='function'))throw new TypeError('AUTHOR_AUTO_POST_REFRESH_PROVIDERS_REQUIRED')
 const vault=createAuthorAutoPostTokenVault({env})
 const store=createAuthorAutoPostRefreshStore(db)
 const refresh=createAuthorAutoPostRefreshProviders({vault,threads,tiktok})
 return createAuthorAutoPostRefreshWorker({store,refresh,onError})
}

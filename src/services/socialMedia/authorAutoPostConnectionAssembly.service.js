import {createAuthorAutoPostTokenVault} from './authorAutoPostTokenVault.service.js'
import {createAuthorAutoPostOtherConnections} from './authorAutoPostOtherConnections.service.js'
import {createAuthorAutoPostTelegramLink} from './authorAutoPostTelegramLink.service.js'
import {createAuthorTelegramConnectionVerifier} from './authorAutoPostTelegramConnection.service.js'
import {createAuthorTelegramTransport} from './authorAutoPostTelegramTransport.service.js'
import {createAuthorAutoPostThreadsOAuth,authorThreadsEnvironment} from './authorAutoPostThreadsOAuth.service.js'
import {createAuthorAutoPostInstagramOAuth,authorInstagramEnvironment} from './authorAutoPostInstagramOAuth.service.js'
import {createAuthorInstagramSelection} from './authorAutoPostInstagramSelection.service.js'
import {createAuthorAutoPostTikTokOAuth,createAuthorTikTokStateStore} from './authorAutoPostTikTokOAuth.service.js'
import {createAuthorTikTokConnection} from './authorAutoPostTikTokConnection.service.js'
import {createSocialOAuthStateStore} from './socialOAuthState.service.js'
import {createThreadsOAuth} from './threadsOAuth.service.js'
import {createFacebookOAuth} from './facebookOAuth.service.js'
import {createFacebookOAuthGrants} from './facebookOAuthGrants.service.js'
import {autoPostError} from './authorAutoPostRpc.service.js'

export function createAuthorAutoPostConnectionAssembly({db,env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 const vault=createAuthorAutoPostTokenVault({env}),connections=createAuthorAutoPostOtherConnections({db,vault,clock}),stateStore=createSocialOAuthStateStore(db)
 const providers=new Map()
 function get(platform){
  if(providers.has(platform))return providers.get(platform)
  let value
  if(platform==='telegram')value=createAuthorAutoPostTelegramLink({connections,verify:createAuthorTelegramConnectionVerifier({request:createAuthorTelegramTransport({fetchImpl})})})
  else if(platform==='threads')value=createAuthorAutoPostThreadsOAuth({connections,stateStore,threads:createThreadsOAuth({env:authorThreadsEnvironment(env),fetchImpl,clock})})
  else if(platform==='instagram'){
   const config=authorInstagramEnvironment(env)
   value=createAuthorAutoPostInstagramOAuth({connections,stateStore,selection:createAuthorInstagramSelection({db,vault}),facebook:createFacebookOAuth({env:config,fetchImpl}),grantedPermissions:createFacebookOAuthGrants({env:config,fetchImpl}),clock})
  }else if(platform==='tiktok')value=createAuthorAutoPostTikTokOAuth({connections,store:createAuthorTikTokConnection({db,vault,clock}),stateStore:createAuthorTikTokStateStore(db),env,fetchImpl,clock})
  else throw autoPostError('INVALID_PLATFORM')
  providers.set(platform,value)
  return value
 }
 return {get}
}

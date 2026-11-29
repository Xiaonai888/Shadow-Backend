import {createAuthorAutoPostTikTokConsentStore} from './authorAutoPostTikTokConsentStore.service.js'
import {createAuthorAutoPostTikTokConsent} from './authorAutoPostTikTokConsent.service.js'
import {createAuthorAutoPostTokenVault} from './authorAutoPostTokenVault.service.js'
import {createAuthorTikTokTransport} from './authorAutoPostTikTokTransport.service.js'

export function createAuthorAutoPostConsentIntegration({db,env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_DB_REQUIRED')
 const store=createAuthorAutoPostTikTokConsentStore(db)
 if(env.AUTHOR_AUTO_POST_TIKTOK_CONSENT_ENABLED!=='true')return {store,consent:null}
 const consent=createAuthorAutoPostTikTokConsent({store,vault:createAuthorAutoPostTokenVault({env}),request:createAuthorTikTokTransport({fetchImpl}),verifiedMediaBase:env.AUTHOR_AUTO_POST_TIKTOK_VERIFIED_MEDIA_BASE,clock})
 return {store,consent}
}

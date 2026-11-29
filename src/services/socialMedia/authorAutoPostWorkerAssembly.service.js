import {createAuthorAutoPostQueueV2} from './authorAutoPostQueueV2.service.js'
import {createAuthorAutoPostPublisherV2} from './authorAutoPostPublisherV2.service.js'
import {createAuthorAutoPostContent} from './authorAutoPostContent.service.js'
import {createAuthorAutoPostPlatformPublishers} from './authorAutoPostPlatformPublishers.service.js'
import {createAuthorAutoPostTelegramAdapter} from './authorAutoPostTelegramAdapter.service.js'
import {createAuthorAutoPostTokenVault} from './authorAutoPostTokenVault.service.js'
import {createAuthorTelegramTransport} from './authorAutoPostTelegramTransport.service.js'
import {createAuthorAutoPostMangaLoader} from './authorAutoPostMangaLoader.service.js'
import {createAuthorAutoPostTikTokConsentAdapter} from './authorAutoPostTikTokConsentAdapter.service.js'

export function createAuthorAutoPostWorkerAssembly({db,plainText,providers,consent=null,env=process.env,fetchImpl=globalThis.fetch}={}){
 if(typeof db?.rpc!=='function'||typeof plainText!=='function'||!providers?.facebook)throw new TypeError('AUTHOR_AUTO_POST_WORKER_ASSEMBLY_DEPENDENCIES')
 const vault=createAuthorAutoPostTokenVault({env}),queue=createAuthorAutoPostQueueV2({db})
 const publishers=createAuthorAutoPostPlatformPublishers({db,decryptToken:vault.decrypt,facebook:providers.facebook,instagram:providers.instagram,threads:providers.threads})
 if(providers.telegram===true)publishers.telegram=createAuthorAutoPostTelegramAdapter({db,vault,request:createAuthorTelegramTransport({fetchImpl})})
 if(consent)publishers.tiktok=createAuthorAutoPostTikTokConsentAdapter(consent)
 const worker=createAuthorAutoPostPublisherV2({db,queue,buildContent:createAuthorAutoPostContent({plainText}),loadMangaPages:createAuthorAutoPostMangaLoader({db}),publishers,concurrency:1})
 return {enqueue:queue.enqueue,runWorker:worker.run,expireClaim:queue.expireClaim}
}

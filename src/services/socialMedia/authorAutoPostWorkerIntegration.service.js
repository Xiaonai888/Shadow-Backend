import {createAuthorAutoPostQueueV2} from './authorAutoPostQueueV2.service.js'
import {createAuthorAutoPostPublisherV2} from './authorAutoPostPublisherV2.service.js'
import {createAuthorAutoPostContent} from './authorAutoPostContent.service.js'
import {createAuthorAutoPostPlatformPublishers} from './authorAutoPostPlatformPublishers.service.js'
import {createAuthorAutoPostTelegramAdapter} from './authorAutoPostTelegramAdapter.service.js'
import {createAuthorAutoPostTokenVault} from './authorAutoPostTokenVault.service.js'
import {createAuthorTelegramTransport} from './authorAutoPostTelegramTransport.service.js'
import {authorPublishError} from './authorAutoPostPlatformPayload.service.js'

export function createAuthorAutoPostWorkerIntegration({db,plainText,loadMangaPages,facebook,instagram,threads,telegram=false,env=process.env,fetchImpl=globalThis.fetch}={}){
 if(typeof db?.rpc!=='function'||typeof plainText!=='function'||typeof loadMangaPages!=='function'||!facebook)throw new TypeError('AUTHOR_AUTO_POST_WORKER_DEPENDENCIES')
 const vault=createAuthorAutoPostTokenVault({env}),queue=createAuthorAutoPostQueueV2({db})
 const publishers=createAuthorAutoPostPlatformPublishers({db,decryptToken:vault.decrypt,facebook,instagram,threads})
 if(telegram)publishers.telegram=createAuthorAutoPostTelegramAdapter({db,vault,request:createAuthorTelegramTransport({fetchImpl})})
 publishers.tiktok=async()=>{throw authorPublishError('AUTHOR_AUTO_POST_TIKTOK_CONSENT_REQUIRED')}
 const worker=createAuthorAutoPostPublisherV2({db,queue,buildContent:createAuthorAutoPostContent({plainText}),loadMangaPages,publishers,concurrency:1})
 return {enqueue:queue.enqueue,runWorker:worker.run,expireClaim:queue.expireClaim}
}

import {createAdminAutoPostIntegration} from './integration.service.js'
import {createAdminAutoPostMediaStorage} from './mediaStorage.service.js'
import {createAdminAutoPostCredentials} from './credentials.service.js'
import {createAdminAutoPostPublisher} from './publisher.service.js'
import {createAdminAutoPostWorker} from './worker.service.js'
import {promotionDestinationBotToken,createTelegramDestinationVerifier} from '../telegramPromotion/destinationRegistry.service.js'
import {decryptSocialToken} from '../socialMedia/tokenVault.service.js'
import {requestMetaGraph} from '../socialMedia/metaGraphTransport.service.js'
import {createAuthorTelegramTransport} from '../socialMedia/authorAutoPostTelegramTransport.service.js'
// No new configuration, import-time polling, or automatic activation. Mount/start explicitly in integration batch.
export function createAdminAutoPostRuntime({db,env=process.env,onError=code=>console.error('ADMIN_AUTO_POST_RUNTIME',code)}={}){
  let active=false,timer=null,busy=false
  const canPublish=(platform,lang)=>platform==='telegram'?env.TELEGRAM_PROMOTION_DESTINATIONS_ADMIN_ENABLED==='true'&&/^\d+:[A-Za-z0-9_-]+$/.test(promotionDestinationBotToken(lang,env)):platform==='facebook'&&env.SOCIAL_PROMOTION_ADMIN_ENABLED==='true'&&env.SOCIAL_OAUTH_ADMIN_ENABLED==='true'&&env.SOCIAL_PROMOTION_WORKER_ENABLED==='true'&&/^v[1-9]\d*\.\d+$/.test(env.SOCIAL_META_GRAPH_VERSION||'')&&Boolean(env.SOCIAL_META_APP_SECRET)&&/^[a-f0-9]{64}$/i.test(env.SOCIAL_MEDIA_TOKEN_KEY||'')
  const report=code=>{try{onError(code)}catch{}}
  const schedule=(delay)=>{if(!active||busy)return;clearTimeout(timer);timer=setTimeout(()=>void tick(),delay);timer.unref?.()}
  if(!db?.rpc||!db?.from)throw new TypeError("AAP_RUNTIME_DATABASE_REQUIRED")
  const integration=createAdminAutoPostIntegration({db,canQueue:()=>active,canPublish,verifyMedia:createAdminAutoPostMediaStorage({env}),publicOrigin:env.R2_PUBLIC_URL,wake:()=>schedule(0)})
  const credentials=createAdminAutoPostCredentials({db,destinations:integration.destinations,decryptToken:decryptSocialToken,telegramToken:lang=>promotionDestinationBotToken(lang,env),verifyTelegram:createTelegramDestinationVerifier(),canPublish})
  const publisher=createAdminAutoPostPublisher({metaRequest:requestMetaGraph,telegramRequest:createAuthorTelegramTransport(),publicOrigin:()=>env.R2_PUBLIC_URL})
  const worker=createAdminAutoPostWorker({store:integration.store,credentials,publish:async(job,creds,{check})=>publisher(job,creds,{check:async()=>{await check();if(!canPublish(job.platform,job.language))throw Object.assign(new Error("AAP_PUBLISHING_UNAVAILABLE"),{definite:true,code:"AAP_PUBLISHING_UNAVAILABLE"})}}),enabled:()=>active,onError:report})
  async function tick(){if(!active||busy)return;busy=true;let more=false;try{more=await worker.tick()}finally{busy=false;schedule(more?1000:30000)}}
  return Object.freeze({router:integration.router,start(){if(!active){active=true;schedule(0)}return true},stop(){active=false;clearTimeout(timer);timer=null},isStarted:()=>active})
}

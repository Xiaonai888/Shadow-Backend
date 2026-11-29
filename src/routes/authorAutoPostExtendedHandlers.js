import {authorAutoPostActor,autoPostBody,autoPostHandler} from './authorAutoPostRouteSupport.js'
import {autoPostError,autoPostId} from '../services/socialMedia/authorAutoPostRpc.service.js'

const oauthPlatforms=['instagram','threads','tiktok']
function exact(req,keys){
 const body=autoPostBody(req)
 if(Object.keys(body).length!==keys.length||!keys.every(key=>Object.hasOwn(body,key)))throw autoPostError('INVALID_BODY')
 return body
}
export function createAuthorAutoPostExtendedHandlers({connections,getConsent,onError=()=>{}}={}){
 if(typeof connections?.get!=='function'||typeof getConsent!=='function')throw new TypeError('AUTHOR_AUTO_POST_EXTENDED_DEPENDENCIES')
 const wrap=fn=>autoPostHandler(async req=>{
  try{return await fn(authorAutoPostActor(req),req)}catch(e){
   if(typeof e?.code==='string'&&/^SOCIAL_(?:TIKTOK|THREADS)_[A-Z0-9_]{1,70}$/.test(e.code)&&Number.isInteger(e.status)&&e.status>=400&&e.status<=599)throw autoPostError(e.code,e.status)
   throw e
  }
 },{onError})
 function oauth(req){
  const platform=req.params.platform
  if(!oauthPlatforms.includes(platform))throw autoPostError('INVALID_PLATFORM')
  return connections.get(platform)
 }
 function consent(){const service=getConsent();if(!service)throw autoPostError('TIKTOK_CONSENT_DISABLED',503);return service}
 return {
  start:wrap((actor,req)=>{exact(req,[]);return oauth(req).start(actor)}),
  complete:wrap(async(actor,req)=>{const body=exact(req,['state','code']);const result=await oauth(req).complete(actor,body);return req.params.platform==='instagram'?{selection:result}:result}),
  instagramSelect:wrap((actor,req)=>connections.get('instagram').select(actor,exact(req,['selectionId','externalId']))),
  telegramConnect:wrap((actor,req)=>connections.get('telegram').connect(actor,exact(req,['token','chatId']))),
  consentRead:wrap(async(actor,req)=>({consent:await consent().read(actor.userId,autoPostId(req.params.groupId))})),
  consentSubmit:wrap((actor,req)=>consent().submit(actor.userId,exact(req,['id','payloadHash','confirmed']))),
  consentPoll:wrap((actor,req)=>{exact(req,[]);return consent().poll(actor.userId,autoPostId(req.params.id))}),
  consentCancel:wrap((actor,req)=>{exact(req,[]);return consent().cancel(actor.userId,autoPostId(req.params.id))})
 }
}

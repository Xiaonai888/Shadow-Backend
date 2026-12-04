import { AutoPostError, requireUUID, requireDestinationId, validateAction, validateCreate } from './validation.service.js'
const fail=(code='AAP_INVALID',status=400)=>{throw new AutoPostError(code,status)}
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
// The future Cloudflare finalizer supplies verifyMedia; no URL/key supplied by a client is trusted.
export function createAdminAutoPostRequests({store,destinations,verifyMedia,publicOrigin,canQueue=()=>false,wake=()=>{}}={}){
  if(!store?.create||!destinations?.resolve||typeof canQueue!=='function')throw new TypeError('AAP_REQUEST_DEPENDENCIES')
  const notify=()=>{try{wake()}catch{}}
  return Object.freeze({
    list:query=>store.list(query),
    destinations:query=>destinations.list(query),
    async create(actor,input){
      requireUUID(actor)
      if(!obj(input)||Object.keys(input).some(k=>!['requestId','content','language','destinationIds','mode','scheduledAt','mediaProofs'].includes(k)))fail()
      const {mediaProofs=[],...body}=input
      if(!Array.isArray(mediaProofs)||mediaProofs.length>5||mediaProofs.some(x=>typeof x!=='string'||x.length<16||x.length>4096)||new Set(mediaProofs).size!==mediaProofs.length)fail('AAP_INVALID_MEDIA')
      requireUUID(body.requestId)
      if(typeof body.content!=='string'||body.content.length>10000||/[\u0E00-\u0E7F\x00]/u.test(body.content)||!['km','en'].includes(body.language)||!['draft','now','schedule'].includes(body.mode)||!Array.isArray(body.destinationIds)||body.destinationIds.length>100||new Set(body.destinationIds).size!==body.destinationIds.length)fail()
      body.destinationIds.forEach(requireDestinationId)
      if(body.mode!=='draft'&&canQueue()!==true)fail('AAP_PUBLISHING_UNAVAILABLE',503)
      const targets=await destinations.resolve(body.language,body.destinationIds)
      if(body.mode!=='draft'&&targets.some(x=>x.ready!==true))fail('AAP_DESTINATION_NOT_READY',409)
      // One Telegram request per destination; don't silently split or truncate captions.
      if(targets.some(x=>x.platform==='telegram')&&body.content.length>(mediaProofs.length?1024:4096))fail('AAP_TELEGRAM_TEXT_LIMIT')
      if(mediaProofs.length&&typeof verifyMedia!=='function')fail('AAP_MEDIA_UNAVAILABLE',503)
      const media=mediaProofs.length?await verifyMedia({actorId:actor,requestId:body.requestId,proofs:mediaProofs}):[]
      if(!Array.isArray(media)||media.length!==mediaProofs.length)fail('AAP_INVALID_MEDIA')
      const trusted={media,targets,publicOrigin};validateCreate(body,trusted)
      const saved=await store.create(actor,body,trusted);if(body.mode!=='draft')notify();return saved
    },
    async action(actor,action,input){
      requireUUID(actor);validateAction(action,input)
      if(action!=='cancel'&&canQueue()!==true)fail('AAP_PUBLISHING_UNAVAILABLE',503)
      const saved=await store.action(actor,action,input);notify();return saved
    }
  })
}

import { AutoPostError, requireUUID, requireDestinationId, validateList, validateCreate, validateAction } from './validation.service.js'
const codes={AAP_INVALID:400,AAP_INVALID_TIME:400,AAP_INVALID_MEDIA:400,AAP_INVALID_OUTCOME:400,AAP_DESTINATION_NOT_READY:409,AAP_REQUEST_CONFLICT:409,AAP_NOT_FOUND:404,AAP_STALE:409,AAP_ACTION_CONFLICT:409}
const unavailable=()=>new AutoPostError('AAP_DATABASE_UNAVAILABLE',503)
const validObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const status=new Set(['draft','scheduled','publishing','published','failed','partial','unknown','cancelled'])
function resultPost(v){if(!validObject(v)||typeof v.id!=='string'||!Number.isInteger(v.revision)||!status.has(v.status))throw unavailable();return v}
export function createAdminAutoPostStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('AAP_DATABASE_REQUIRED')
  async function rpc(name,args={}){let r;try{r=await db.rpc(name,args)}catch{throw unavailable()}
    if(!r||r.error){const code=r?.error?.message;if(Object.hasOwn(codes,code))throw new AutoPostError(code,codes[code]);throw unavailable()}
    if(!Object.hasOwn(r,'data'))throw unavailable();return r.data
  }
  return Object.freeze({
    async list(input){const p=validateList(input);const r=await rpc('shadow_aap_list_v1',{p_language:p.language,p_platform:p.platform,p_status:p.status,p_query:p.query,p_page:p.page,p_limit:p.limit,p_day:p.day});if(!validObject(r)||!Array.isArray(r.items)||r.items.length>p.limit||typeof r.hasMore!=='boolean')throw unavailable();for(const row of r.items){resultPost(row);if(typeof row.content!=='string'||!Array.isArray(row.imageUrls)||row.imageUrls.length>5||!Array.isArray(row.destinations)||row.destinations.length>100)throw unavailable()}return r},
    // Caller must enforce verified admin identity, resolve current destination
    // records, verify finalized media ownership, and wake the worker after save.
    async create(actorId,input,trusted){const a=requireUUID(actorId),p=validateCreate(input,trusted);return resultPost(await rpc('shadow_aap_create_v1',{p_actor:a,p_request:p.requestId,p_hash:p.hash,p_content:p.content,p_language:p.language,p_media:p.media,p_targets:p.targets,p_mode:p.mode,p_scheduled:p.scheduledAt}))},
    async action(actorId,action,input){const a=requireUUID(actorId),p=validateAction(action,input);const r=resultPost(await rpc('shadow_aap_action_v1',{p_id:p.id,p_actor:a,p_revision:p.revision,p_action:p.action,p_scheduled:p.scheduledAt,p_destinations:p.destinationIds}));if(r.ok!==true)throw unavailable();return r},
    async claim(){const r=await rpc('shadow_aap_claim_v1');if(r===null)return null;if(!validObject(r)||typeof r.postId!=='string'||typeof r.claimId!=='string'||typeof r.destinationId!=='string'||!['facebook','telegram'].includes(r.platform)||!['km','en'].includes(r.language)||typeof r.content!=='string'||!Array.isArray(r.media)||r.media.length>5||!Number.isInteger(r.attempt)||r.attempt<1||r.attempt>5)throw unavailable();return r},
    async finish(job,{outcome,remoteId=null,errorCode=null}){const id=requireUUID(job?.postId),claim=requireUUID(job?.claimId),destination=requireDestinationId(job?.destinationId);if(!['published','failed','unknown'].includes(outcome)||(outcome==='published'?(typeof remoteId!=='string'||!remoteId||remoteId.length>500||errorCode!==null):(remoteId!==null||typeof errorCode!=='string'||!/^[A-Z0-9_]{1,100}$/.test(errorCode))))throw new AutoPostError('AAP_INVALID_OUTCOME');const r=await rpc('shadow_aap_finish_v1',{p_id:id,p_destination:destination,p_claim:claim,p_outcome:outcome,p_remote_id:remoteId,p_error:errorCode});if(r?.ok===false&&r.state==='stale')return r;if(r?.ok!==true||r.state!==outcome)throw unavailable();return r},
    async expireClaims(){const r=await rpc('shadow_aap_expire_claims_v1');if(!Number.isInteger(r)||r<0||r>20)throw unavailable();return r}
  })
}

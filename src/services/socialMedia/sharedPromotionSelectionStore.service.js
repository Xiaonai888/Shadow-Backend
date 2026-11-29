const languages=new Set(['km','en','zh','ko','ja'])
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const id=v=>typeof v==='string'&&uuid.test(v)
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const states=new Set(['staged','existing','invalid','claim_lost','expired','unsupported'])
const topics=new Set(['gl','bl','romance','fantasy','comedy','trending','hidden','completed','short','new','similar','night','author'])
const fail=code=>{throw Object.assign(new Error(code),{code})}
function project(r,language){
  if(!id(r?.source_queue_id)||r.language!==language||!['update','solo','group'].includes(r.post_kind)||!date(r.source_due_at)||!date(r.selected_at)||!date(r.expires_at)||Date.parse(r.expires_at)<=Date.parse(r.selected_at)||!Array.isArray(r.items)||(r.topic!==null&&!topics.has(r.topic)))fail('SHARED_PROMOTION_RESPONSE_INVALID')
  const group=r.post_kind==='group'
  if(group?(r.items.length<3||r.items.length>5||typeof r.caption_id!=='string'||!r.caption_id||r.caption_id.length>200||r.topic===null):(r.items.length!==1||r.caption_id!==null))fail('SHARED_PROMOTION_RESPONSE_INVALID')
  const items=r.items.map(x=>{if(!id(x?.storyId)||!id(x?.episodeId))fail('SHARED_PROMOTION_RESPONSE_INVALID');return {storyId:x.storyId,episodeId:x.episodeId}})
  if(new Set(items.map(x=>x.storyId)).size!==items.length||new Set(items.map(x=>x.episodeId)).size!==items.length)fail('SHARED_PROMOTION_RESPONSE_INVALID')
  return {sourceId:r.source_queue_id,language,kind:r.post_kind,topic:r.topic,captionId:r.caption_id,items,sourceDueAt:r.source_due_at,selectedAt:r.selected_at,expiresAt:r.expires_at}
}
export function createSharedPromotionSelectionStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('SHARED_PROMOTION_DB_REQUIRED')
  async function call(name,args){let r;try{r=await db.rpc(name,args)}catch{fail('SHARED_PROMOTION_DATABASE_FAILED')}if(r?.error)fail('SHARED_PROMOTION_DATABASE_FAILED');return r?.data}
  return {
    async stage(job){
      if(!id(job?.id)||!Number.isInteger(job.attempts)||job.attempts<1||job.attempts>5)fail('SHARED_PROMOTION_JOB_INVALID')
      const data=await call('shared_promotion_selection_stage_v9',{p_queue:job.id,p_attempt:job.attempts})
      if(!states.has(data?.state))fail('SHARED_PROMOTION_RESPONSE_INVALID')
      return {state:data.state}
    },
    async list(language,{limit=20,after=null}={}){
      if(!languages.has(language)||!Number.isInteger(limit)||limit<1||limit>50||(after!==null&&(!date(after.selectedAt)||!id(after.sourceId))))fail('SHARED_PROMOTION_LIST_INVALID')
      const data=await call('shared_promotion_selection_list_v9',{p_language:language,p_limit:limit,p_after_at:after?.selectedAt??null,p_after_id:after?.sourceId??null})
      if(!Array.isArray(data)||data.length>limit)fail('SHARED_PROMOTION_RESPONSE_INVALID')
      const items=data.map(r=>project(r,language))
      if(new Set(items.map(x=>x.sourceId)).size!==items.length)fail('SHARED_PROMOTION_RESPONSE_INVALID')
      const last=items.at(-1)
      return {items,nextCursor:items.length===limit?{selectedAt:last.selectedAt,sourceId:last.sourceId}:null}
    }
  }
}

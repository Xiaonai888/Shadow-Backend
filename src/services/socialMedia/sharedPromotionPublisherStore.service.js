const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const id=v=>typeof v==='string'&&uuid.test(v)
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const languages=new Set(['km','en','zh','ko','ja'])
const platforms=new Set(['facebook','instagram','threads'])
const topics=new Set(['solo','update','gl','bl','romance','fantasy','comedy','trending','hidden','completed','short','new','night'])
const reasons=new Set(['account_unavailable','unsupported_topic','ineligible','duplicate'])
const fail=code=>{throw Object.assign(new Error(code),{code})}
export function createSharedPromotionPublisherStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('SOCIAL_SHARED_DB_REQUIRED')
  async function call(name,args={}){
    let r
    try{r=await db.rpc(name,args)}catch{fail('SOCIAL_SHARED_DATABASE_FAILED')}
    if(r?.error)fail('SOCIAL_SHARED_DATABASE_FAILED')
    return r?.data
  }
  function key(job){
    if(!id(job?.id)||!id(job.worker_claim_id)||!id(job.shared_source_queue_id))fail('SOCIAL_SHARED_CLAIM_INVALID')
    return {p_job:job.id,p_claim:job.worker_claim_id}
  }
  return {
    async linkNext(){
      const r=await call('shared_promotion_link_next_v11')
      if(r?.state==='idle')return {state:'idle'}
      if(r?.state==='linked'&&id(r.jobId))return {state:'linked',jobId:r.jobId}
      if(r?.state==='skipped'&&reasons.has(r.reason))return {state:'skipped',reason:r.reason}
      fail('SOCIAL_SHARED_RESPONSE_INVALID')
    },
    async claim(){
      const r=await call('shared_promotion_claim_v11')
      if(r===null)return null
      const j=r?.job
      key(j)
      if(!id(j.connection_id)||j.owner_type!=='admin'||j.owner_id!=='shadow'||j.status!=='publishing'||j.content_mode!=='short'||j.rule_id!==null||j.rule_revision!==null||!languages.has(j.language)||!topics.has(j.source_topic)||!['update','solo','group'].includes(j.post_kind)||!date(j.scheduled_at)||!date(j.created_at)||!Array.isArray(r.items))fail('SOCIAL_SHARED_RESPONSE_INVALID')
      const group=j.post_kind==='group'
      if((j.post_kind==='update')!==(j.source_topic==='update')||(group?(r.items.length<3||r.items.length>5||typeof j.caption_id!=='string'||!j.caption_id||j.caption_id.length>160||j.source_topic==='solo'):(r.items.length!==1||j.caption_id!==null)))fail('SOCIAL_SHARED_RESPONSE_INVALID')
      const items=r.items.map((x,i)=>{
        if(x?.job_id!==j.id||x.position!==i+1||!id(x.story_id)||!id(x.episode_id))fail('SOCIAL_SHARED_RESPONSE_INVALID')
        return {position:x.position,story_id:x.story_id,episode_id:x.episode_id}
      })
      if(items[0].story_id!==j.story_id||items[0].episode_id!==j.episode_id||new Set(items.map(x=>x.story_id)).size!==items.length||new Set(items.map(x=>x.episode_id)).size!==items.length)fail('SOCIAL_SHARED_RESPONSE_INVALID')
      return {job:{id:j.id,connection_id:j.connection_id,worker_claim_id:j.worker_claim_id,shared_source_queue_id:j.shared_source_queue_id,language:j.language,post_kind:j.post_kind,source_topic:j.source_topic,caption_id:j.caption_id,scheduled_at:j.scheduled_at,rule_id:j.id,rule_revision:j.created_at},items}
    },
    async context(job){
      const r=await call('shared_promotion_context_v11',key(job))
      if(r===null)return null
      const c=r?.connection
      if(c?.id!==job.connection_id||c.owner_type!=='admin'||c.owner_id!=='shadow'||!platforms.has(c.platform)||typeof c.external_id!=='string'||!/^\d{1,40}$/.test(c.external_id)||typeof c.token_ciphertext!=='string'||!c.token_ciphertext)fail('SOCIAL_SHARED_RESPONSE_INVALID')
      return {connection:{id:c.id,owner_type:c.owner_type,owner_id:c.owner_id,platform:c.platform,external_id:c.external_id,token_ciphertext:c.token_ciphertext},rule:{id:job.id,language:job.language,source_topic:job.source_topic,updated_at:job.rule_revision}}
    },
    async finish(job,status,{postId=null,errorCode=null}={}){
      if(!['published','failed','needs_review','cancelled'].includes(status)||(status==='published'?typeof postId!=='string'||!/^\d{1,40}(?:_\d{1,40})?$/.test(postId)||errorCode!==null:postId!==null||typeof errorCode!=='string'||!/^[A-Z0-9_]{1,100}$/.test(errorCode)))fail('SOCIAL_SHARED_FINISH_INVALID')
      if(await call('shared_promotion_finish_v11',{...key(job),p_status:status,p_post_id:postId,p_error_code:errorCode})!==true)fail('SOCIAL_SHARED_CLAIM_LOST')
      return true
    }
  }
}

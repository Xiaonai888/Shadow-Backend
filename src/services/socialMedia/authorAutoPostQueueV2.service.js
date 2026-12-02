import { AUTHOR_AUTO_POST_PLATFORMS } from './authorAutoPostSettings.service.js'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const codes=/^[A-Z0-9_]{1,100}$/
const platforms=new Set(AUTHOR_AUTO_POST_PLATFORMS)
const states=new Set(['published','failed','cancelled','needs_review'])
const groupStates=new Set(['published','partial','failed','cancelled','needs_review'])
// Telegram now has two slots. Keep the old caps for the other platforms.
const platformCap=p=>p==='facebook'?5:p==='telegram'?2:1
const maxTargets=9 // Preserve the existing SQL finish contract.
const withinCaps=rows=>Array.from(platforms).every(p=>rows.filter(x=>x?.platform===p).length<=platformCap(p))
const invalid=()=>new TypeError('AUTHOR_AUTO_POST_QUEUE_INVALID')
const responseError=()=>new Error('AUTHOR_AUTO_POST_QUEUE_RESPONSE_INVALID')
const id=value=>{if(typeof value!=='string'||!uuid.test(value))throw invalid();return value.toLowerCase()}
const validId=value=>typeof value==='string'&&uuid.test(value)

export function normalizeAuthorAutoPostResultsV2(results){
  if(!Array.isArray(results)||results.length<1||results.length>maxTargets||!withinCaps(results))throw invalid()
  const seen=new Set()
  return results.map(row=>{
    if(!row||typeof row!=='object'||!platforms.has(row.platform)||!validId(row.connection_id)||seen.has(row.connection_id.toLowerCase())||!states.has(row.status))throw invalid()
    seen.add(row.connection_id.toLowerCase())
    const postId=row.external_post_id??null,errorCode=row.error_code??null
    if(row.status==='published'?(typeof postId!=='string'||!postId.trim()||postId.length>300||errorCode!==null):(postId!==null||typeof errorCode!=='string'||!codes.test(errorCode)))throw invalid()
    return {connection_id:id(row.connection_id),platform:row.platform,status:row.status,external_post_id:postId,error_code:errorCode}
  })
}

export function createAuthorAutoPostQueueV2({db}={}){
  if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_QUEUE_DB_REQUIRED')
  async function call(name,args={}){
    const {data,error}=await db.rpc(name,args)
    if(error||!data||typeof data.state!=='string')throw new Error('AUTHOR_AUTO_POST_QUEUE_DATABASE_ERROR')
    return data
  }
  return {
    async enqueue({authorId,storyId,episodeId,mode,slot}={}){
      if(!['update','promotion'].includes(mode)||typeof slot!=='string'||!Number.isFinite(Date.parse(slot)))throw invalid()
      const data=await call('author_auto_post_enqueue_v2',{p_author:id(authorId),p_story:id(storyId),p_episode:id(episodeId),p_mode:mode,p_slot:new Date(slot).toISOString()})
      if(!['queued','existing','disabled','ineligible','no_connections','no_credit','invalid'].includes(data.state)||(['queued','existing'].includes(data.state)&&!validId(data.group_id))||(data.state==='queued'&&(!Number.isInteger(data.platform_count)||data.platform_count<1||data.platform_count>5||!Number.isInteger(data.target_count)||data.target_count<data.platform_count||data.target_count>maxTargets||!['weekly','purchased'].includes(data.credit_source))))throw responseError()
      return data
    },
    async claim(){
      const data=await call('author_auto_post_claim_v2')
      if(['idle','busy'].includes(data.state))return data
      if(data.state==='cancelled'&&validId(data.group_id))return data
      const g=data.group,t=data.targets,c=data.content
      if(data.state!=='claimed'||!validId(g?.id)||!validId(g?.claim_id)||!validId(g?.author_id)||!validId(g?.story_id)||!validId(g?.episode_id)||g.status!=='publishing'||!Number.isInteger(g.content_percent)||g.content_percent<10||g.content_percent>100||g.content_percent%10!==0||!Array.isArray(t)||t.length<1||t.length>maxTargets||!t.every(x=>platforms.has(x?.platform)&&validId(x.connection_id)&&typeof x.external_id==='string'&&x.external_id.length>0&&typeof x.token_ciphertext==='string'&&x.token_ciphertext.length>0&&typeof x.connection_revision==='string')||new Set(t.map(x=>x.connection_id.toLowerCase())).size!==t.length||!withinCaps(t)||c?.story?.id!==g.story_id||c?.episode?.id!==g.episode_id)throw responseError()
      return data
    },
    async finish(group,results){
      const data=await call('author_auto_post_finish_v2',{p_group:id(group?.id),p_claim:id(group?.claim_id),p_results:normalizeAuthorAutoPostResultsV2(results)})
      if(!['ok','already_finished','claim_lost','invalid'].includes(data.state)||(['ok','already_finished'].includes(data.state)&&!groupStates.has(data.group_status)))throw responseError()
      return data
    },
    async expireClaim(){
      const data=await call('author_auto_post_expire_claim_v1')
      if(!['idle','busy','needs_review'].includes(data.state)||(data.state==='needs_review'&&!validId(data.group_id)))throw responseError()
      return data
    }
  }
}

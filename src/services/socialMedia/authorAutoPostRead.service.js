import {autoPostId,autoPostPage,autoPostChoice,autoPostError,createAuthorAutoPostRpc} from './authorAutoPostRpc.service.js'
const filters=['all','queued','publishing','published','partial','failed','cancelled','needs_review']
const platformNames=['facebook','telegram','instagram','tiktok','threads']
const count=v=>Number.isSafeInteger(v)&&v>=0
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const positive=v=>count(v)&&v>0
export function createAuthorAutoPostReadService({db}={}){
 const {call,paged}=createAuthorAutoPostRpc(db)
 const user=v=>autoPostId(v,401)
 return {
  async overview(userId){
   const data=await call('author_auto_post_overview_v1',{p_user_id:user(userId)})
   const {snapshot:s,membership:m,summary}=data
   const valid=s?.author_id&&s.author_id===m?.author_id&&s.settings&&s.credits&&s.system&&typeof s.system.enabled==='boolean'&&count(s.system.weekly_free_posts)&&['free','premium'].includes(m.plan)&&date(m.server_time)&&(m.premium_expires_at===null||date(m.premium_expires_at))&&positive(m.facebook_limit)&&m.facebook_limit<=5&&positive(m.premium_offer?.diamonds)&&positive(m.premium_offer?.days)&&positive(m.premium_offer?.facebook_limit)&&m.premium_offer.facebook_limit<=5&&positive(m.credit_offer?.diamonds)&&positive(m.credit_offer?.credits)&&count(m.remaining_days)&&Array.isArray(m.allowed_platforms)&&m.allowed_platforms.every(x=>platformNames.includes(x))&&summary&&Array.isArray(m.connections)&&['published','queued','failed','needs_review','partial'].every(k=>count(summary[k]))
   if(!valid)throw autoPostError('RESPONSE_INVALID',503)
   autoPostId(s.author_id,503)
   if((m.plan==='premium')!==(m.premium_expires_at!==null&&Date.parse(m.premium_expires_at)>Date.parse(m.server_time))||(m.plan==='free'&&(m.facebook_limit!==1||m.allowed_platforms.length!==1||m.allowed_platforms[0]!=='telegram')))throw autoPostError('RESPONSE_INVALID',503)
   const connections=m.connections.map(c=>{
    if(!c||!platformNames.includes(c.platform)||typeof c.display_name!=='string'||!['disabled','connected','reauth_required'].includes(c.status)||![c.primary,c.entitled,c.platform_enabled,c.paused].every(v=>typeof v==='boolean')||(c.entitled&&!m.allowed_platforms.includes(c.platform)))throw autoPostError('RESPONSE_INVALID',503)
    return {id:autoPostId(c.id,503),platform:c.platform,display_name:c.display_name,external_id:c.external_id,status:c.status,primary:c.primary,entitled:c.entitled,platform_enabled:c.platform_enabled,paused:c.paused,expires_at:c.expires_at}
   })
   if(connections.filter(c=>c.entitled&&c.platform==='facebook').length>m.facebook_limit||platformNames.filter(p=>p!=='facebook').some(p=>connections.filter(c=>c.entitled&&c.platform===p).length>(p==='telegram'?2:1)))throw autoPostError('RESPONSE_INVALID',503)
   return {state:'ok',snapshot:s,membership:{state:'ok',author_id:m.author_id,plan:m.plan,premium_expires_at:m.premium_expires_at,server_time:m.server_time,primary_facebook_connection_id:m.primary_facebook_connection_id,facebook_limit:m.facebook_limit,allowed_platforms:m.allowed_platforms,premium_offer:m.premium_offer,credit_offer:m.credit_offer,remaining_days:m.remaining_days,connections},summary}
  },
  stories(userId,page=1){return paged('author_auto_post_stories_v1',{p_user_id:user(userId),p_page:autoPostPage(page)})},
  history(userId,page=1,filter='all'){return paged('author_auto_post_history_v1',{p_user_id:user(userId),p_page:autoPostPage(page),p_filter:autoPostChoice(filter,filters)})},
  creditHistory(userId,page=1,kind='purchases'){return paged('author_auto_post_credit_history_v1',{p_user_id:user(userId),p_page:autoPostPage(page),p_kind:autoPostChoice(kind,['purchases','usage'])})}
 }
}

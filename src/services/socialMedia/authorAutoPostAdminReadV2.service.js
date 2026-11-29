import {autoPostId,autoPostPage,autoPostChoice,autoPostError,createAuthorAutoPostRpc} from './authorAutoPostRpc.service.js'
export function createAuthorAutoPostAdminReadV2({db}={}){
 const {call,paged}=createAuthorAutoPostRpc(db)
 return {
  async detail(authorId){
   const id=autoPostId(authorId)
   const data=await call('author_auto_post_admin_detail_v2',{p_author:id})
   if(data.author?.id!==id||!['free','premium'].includes(data.membership?.plan)||!Array.isArray(data.connections)||!Number.isSafeInteger(data.membership.remaining_days)||data.membership.remaining_days<0)throw autoPostError('ADMIN_RESPONSE_INVALID',503)
   return {...data,connections:data.connections.map(c=>({id:autoPostId(c.id,503),platform:c.platform,external_id:c.external_id,display_name:c.display_name,status:c.status,author_paused:c.author_paused,author_admin_paused:c.author_admin_paused,token_expires_at:c.token_expires_at,created_at:c.created_at,updated_at:c.updated_at,entitled:c.entitled,primary:c.primary,platform_enabled:c.platform_enabled}))}
  },
  purchases({authorId=null,product='all',page=1}={}){
   return paged('author_auto_post_admin_purchase_history_v1',{p_author:authorId===null?null:autoPostId(authorId),p_product:autoPostChoice(product,['all','premium','credits']),p_page:autoPostPage(page)})
  }
 }
}

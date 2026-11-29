import {createAuthorAutoPostRpc,autoPostId,autoPostError} from './authorAutoPostRpc.service.js'
const hash=v=>{if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))throw autoPostError('TIKTOK_HASH_INVALID');return v}
export function createAuthorAutoPostTikTokConsentStore(db){
 const rpc=createAuthorAutoPostRpc(db)
 return {
  async expire(){const {data,error}=await db.rpc('author_auto_post_tiktok_expire_v1');if(error||!['ok','idle','conflict'].includes(data?.state))throw autoPostError('DATABASE_ERROR',503);return data},
  stage({group,target,post,payloadHash}){return rpc.call('author_auto_post_tiktok_stage_v1',{p_group:autoPostId(group.id),p_claim:autoPostId(group.claim_id),p_connection:autoPostId(target.connection_id),p_revision:target.connection_revision,p_payload:post,p_hash:hash(payloadHash)})},
  read(userId,groupId){return rpc.call('author_auto_post_tiktok_read_v1',{p_user:autoPostId(userId,401),p_group:autoPostId(groupId)})},
  begin(userId,id,payloadHash){return rpc.call('author_auto_post_tiktok_begin_v1',{p_user:autoPostId(userId,401),p_id:autoPostId(id),p_hash:hash(payloadHash)})},
  poll(userId,id){return rpc.call('author_auto_post_tiktok_poll_v1',{p_user:autoPostId(userId,401),p_id:autoPostId(id)})},
  result(userId,id,{status,publishId=null,postId=null,errorCode=null}){return rpc.call('author_auto_post_tiktok_result_v1',{p_user:autoPostId(userId,401),p_id:autoPostId(id),p_status:status,p_publish:publishId,p_post:postId,p_error:errorCode})}
 }
}

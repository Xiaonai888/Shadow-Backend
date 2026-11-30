import {createAuthorAutoPostRpc} from './authorAutoPostRpc.service.js'

export function createAuthorAutoPostManagedTelegramStore(db){
 const rpc=createAuthorAutoPostRpc(db)
 const call=(action,args={})=>rpc.call('author_auto_post_telegram_link_v1',{p_action:action,...args})
 const actor=c=>({p_author:c.authorId,p_user:c.userId,p_session:c.sessionHash})
 return {
  issue:(c,hash,request)=>call('issue',{...actor(c),p_hash:hash,p_request:request}),
  bind:(hash,user)=>call('bind',{p_hash:hash,p_tg_user:user}),
  lookup:(request,user)=>call('lookup',{p_request:request,p_tg_user:user}),
  ready:(request,user,hash,chat,name)=>call('ready',{p_request:request,p_tg_user:user,p_hash:hash,p_chat:chat,p_name:name}),
  status:c=>call('status',actor(c)),
  confirm:(c,row,name,cipher)=>call('confirm',{...actor(c),p_hash:row.challenge_hash,p_chat:row.chat_id,p_tg_user:row.telegram_user_id,p_name:name,p_cipher:cipher}),
  cancel:c=>call('cancel',actor(c))
 }
}

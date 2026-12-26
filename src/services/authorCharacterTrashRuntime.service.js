import { randomUUID } from 'node:crypto';
import { trashFailure, trashPage, deletionGeneration } from './authorCharacterTrashPolicy.service.js';
export function createTrashRuntime({rpc,validateId,grant,log=console.error}) {
  async function call(name,args) {
    try {
      const {data,error}=await rpc(name,args);
      if(error) throw error;
      if(data?.ok!==true) throw new Error('INVALID_RPC_RESPONSE');
      return data;
    } catch(error) {
      const safe=trashFailure(error);
      if(safe.statusCode>=500) {
        const reference=randomUUID();
        log('[character-trash]',{reference,stage:name,operation:args.p_action||'list',databaseCode:/^[A-Z0-9]{5}$/.test(error?.code||'')?error.code:'UNKNOWN'});
        safe.message += ` Reference: ${reference}`;
      }
      throw safe;
    }
  }
  function owner(user) {if(typeof user!=='string'||!user.trim()) throw Object.assign(new Error('Authentication required.'),{code:'CHARACTER_AUTHOR_REQUIRED',statusCode:403});return user;}
  async function action(user,id,operation,body) {
    return call('author_character_trash_action_v1',{p_user_id:owner(user),p_id:validateId(id),p_action:operation,p_expected_deleted_at:operation==='move'?null:deletionGeneration(body)});
  }
  return {
    async list(user,query={}) {
      const data=await call('author_character_trash_list_v1',{p_user_id:owner(user),p_page:trashPage(query.page,1,100000),p_limit:trashPage(query.limit,20,20)});
      if(!Array.isArray(data.items)||data.items.length>20) throw trashFailure(null);
      const items=await Promise.all(data.items.map(async row=>{const {profile_url,...rest}=row;return {...rest,profile_media:profile_url?await grant(profile_url,'profile'):null};}));
      return {...data,items};
    },
    move:(u,id)=>action(u,id,'move'), restore:(u,id,b)=>action(u,id,'restore',b), hide:(u,id,b)=>action(u,id,'hide',b)
  };
}

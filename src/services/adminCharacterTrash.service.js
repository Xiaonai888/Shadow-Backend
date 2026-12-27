import {supabase} from '../config/supabase.js'
import {trashQuery,validateTrash} from './adminCharacterTrashPolicy.mjs'
const cache=new Map(), pending=new Map();
export async function getAdminCharacterTrashOverview(query={}){
 const args=trashQuery(query), key=JSON.stringify(args), hit=cache.get(key);
 if(hit&&hit.until>Date.now()) return hit.data;
 if(pending.has(key)) return pending.get(key);
 if(pending.size>=8) throw Object.assign(new Error('Character Trash busy'),{code:'ADMIN_CHARACTER_TRASH_BUSY',statusCode:503});
 const task=(async()=>{try{
 const {data,error}=await supabase.rpc('admin_character_trash_overview_v1',args).abortSignal(AbortSignal.timeout(15000));
 if(error) throw error;
 const result=validateTrash(data);
 if(cache.size>=32) cache.delete(cache.keys().next().value);
 cache.set(key,{data:result,until:Date.now()+15000});return result;
 }catch(error){console.error('[admin-character-trash]',{stage:'READ_TRASH',code:error?.code||error?.name||'ERROR'});throw Object.assign(new Error('Character Trash monitoring unavailable'),{code:'ADMIN_CHARACTER_TRASH_UNAVAILABLE',statusCode:503});}})();
 pending.set(key,task);try{return await task}finally{pending.delete(key)}
}

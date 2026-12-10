import {LearningAdminError} from './learningAdminPolicy.js';
// Restricted RPCs installed by the next SQL migration. No direct table grants.
function mapped(error){const code=error?.code;if(code==='22023'||code==='22P02')return new LearningAdminError('Invalid learning request.');if(code==='P0002')return new LearningAdminError('Learning word not found.',404,'DICTIONARY_LEARNING_NOT_FOUND');if(code==='40001'||code==='P0001')return new LearningAdminError('Learning word changed or requires entry review.',409,'DICTIONARY_LEARNING_CONFLICT');return new LearningAdminError('Learning database unavailable.',503,'DICTIONARY_LEARNING_UNAVAILABLE');}
export function createLearningAdminRepository(supabase){
  if(typeof supabase?.rpc!=='function')throw Error('Supabase service client required');
  async function rpc(name,args={}){const r=await supabase.rpc(name,args);if(r?.error)throw mapped(r.error);if(!r?.data||typeof r.data!=='object'||Array.isArray(r.data))throw mapped();return r.data;}
  return Object.freeze({
    overview:()=>rpc('shadow_dictionary_learning_admin_overview'),
    queue:({limit,offset,language,status})=>rpc('shadow_dictionary_learning_admin_queue',{p_limit:limit,p_offset:offset,p_language:language,p_status:status}),
    runs:({limit,offset,status})=>rpc('shadow_dictionary_learning_admin_runs',{p_limit:limit,p_offset:offset,p_status:status}),
    resolve:(actor,{language,word,action})=>rpc('shadow_dictionary_learning_admin_resolve',{p_actor:actor,p_language:language,p_word:word,p_action:action})
  });
}

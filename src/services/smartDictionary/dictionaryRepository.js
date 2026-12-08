import { DictionaryError, actor, uuid, revision, validateList, enumValue, REVIEW_STATUSES, note } from './dictionaryValidation.js';

// The service-role client is injected by the server. Never expose this repository to reader routes.
const ENTRY_FIELDS='id,language,kind,source_text,replacement_text,safe,enabled,review_status,origin,note,created_by,updated_by,reviewed_by,reviewed_at,created_at,updated_at';
const STATE_FIELDS='draft_revision,generation,active_release_id,updated_at';
const RELEASE_FIELDS='id,draft_revision,created_by,created_at';
function dbError(error){
  if(error.code==='40001')return new DictionaryError('Dictionary changed. Reload before retrying.',409,'DICTIONARY_CONFLICT');
  if(error.code==='23505')return new DictionaryError('Dictionary entry already exists.',409,'DICTIONARY_DUPLICATE');
  if(error.code==='P0002'||error.code==='PGRST116')return new DictionaryError('Dictionary record not found.',404,'DICTIONARY_NOT_FOUND');
  if(['22023','23502','23514','22P02'].includes(error.code))return new DictionaryError('Dictionary operation failed validation.',400,'DICTIONARY_INVALID');
  return new DictionaryError('Dictionary database unavailable.',503,'DICTIONARY_DB_UNAVAILABLE');
}
async function unwrap(query){const r=await query;if(r.error)throw dbError(r.error);return r.data;}
export function createDictionaryRepository(supabase){
  if(typeof supabase?.from!=='function'||typeof supabase?.rpc!=='function')throw Error('Supabase service client required');
  return Object.freeze({
    async state(){return unwrap(supabase.from('shadow_dictionary_state').select(STATE_FIELDS).eq('id',1).single());},
    async listEntries(input={}){const f=validateList(input);let q=supabase.from('shadow_dictionary_entries').select(ENTRY_FIELDS,{count:'exact'});if(f.language)q=q.eq('language',f.language);if(f.kind)q=q.eq('kind',f.kind);if(f.reviewStatus)q=q.eq('review_status',f.reviewStatus);const r=await q.order('updated_at',{ascending:false}).order('id',{ascending:true}).range(f.offset,f.offset+f.limit-1);if(r.error)throw dbError(r.error);return {items:r.data??[],total:r.count??null,limit:f.limit,offset:f.offset};},
    async entry(id){return unwrap(supabase.from('shadow_dictionary_entries').select(ENTRY_FIELDS).eq('id',uuid(id)).single());},
    async listReleases(input={}){const {limit,offset}=validateList(input);const r=await supabase.from('shadow_dictionary_releases').select(RELEASE_FIELDS,{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:true}).range(offset,offset+limit-1);if(r.error)throw dbError(r.error);return {items:r.data??[],total:r.count??null,limit,offset};},
    async release(id){return unwrap(supabase.from('shadow_dictionary_releases').select(`${RELEASE_FIELDS},payload`).eq('id',uuid(id)).single());},
    async write({action,admin,expectedRevision,id,entry,origin='manual',reviewStatus,reviewNote}){
      enumValue(action,['create','edit','review','delete'],'action');const args={p_action:action,p_actor:actor(admin),p_expected_revision:revision(expectedRevision)};
      if(action!=='create')args.p_id=uuid(id);
      if(action==='create'||action==='edit'){if(!entry)throw new DictionaryError('Entry required');Object.assign(args,{p_language:entry.language,p_kind:entry.kind,p_source:entry.source,p_replacement:entry.replacement,p_safe:entry.safe,p_enabled:entry.enabled,p_note:entry.note});if(action==='create')args.p_origin=enumValue(origin,['manual','import','gemini'],'origin');}
      if(action==='review')Object.assign(args,{p_review_status:enumValue(reviewStatus,REVIEW_STATUSES,'review status'),p_note:note(reviewNote)});
      return unwrap(supabase.rpc('shadow_dictionary_write_entry',args));
    },
    async stage(admin,expectedRevision){return unwrap(supabase.rpc('shadow_dictionary_stage_release',{p_actor:actor(admin),p_expected_revision:revision(expectedRevision)}));},
    // This low-level RPC must only be called by the future verified static publisher.
    async activate(admin,id,expectedGeneration,rollback=false){if(typeof rollback!=='boolean')throw new DictionaryError('Invalid rollback flag');return unwrap(supabase.rpc('shadow_dictionary_activate_release',{p_actor:actor(admin),p_release_id:uuid(id),p_expected_generation:revision(expectedGeneration),p_rollback:rollback}));}
  });
}

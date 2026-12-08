import {DictionaryError,actor,validateList} from './dictionaryValidation.js';
// Mount behind existing requireAdminPermission('system_control.manage') and owner guard.
// No route trusts actor/origin from the body. No public scan or release endpoints.
export function createDictionaryAdminHandlers({service,publisher,gemini}){
  const owner=req=>{if(req.admin?.role!=='owner'||!req.admin?.admin_id)throw new DictionaryError('Owner access required.',403,'DICTIONARY_OWNER_REQUIRED');return actor(String(req.admin.admin_id));};
  function wrap(fn){return async(req,res)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');try{const admin=owner(req);return res.json({ok:true,data:await fn(req,admin)});}catch(e){const known=e instanceof DictionaryError;return res.status(known?e.status:503).json({ok:false,code:known?e.code:'DICTIONARY_UNAVAILABLE',message:known?e.message:'Dictionary operation unavailable.'});}};}
  function list(req){const q=req.query??{};const read=(v,fallback)=>v===undefined?fallback:typeof v==='string'&&/^\d{1,6}$/u.test(v)?Number(v):NaN;return validateList({limit:read(q.limit,50),offset:read(q.offset,0),language:q.language,kind:q.kind,reviewStatus:q.reviewStatus});}
  return Object.freeze({
    status:wrap(async()=>({...await publisher.status(),gemini:gemini.status()})),entries:wrap(req=>service.listEntries(list(req))),releases:wrap(req=>service.listReleases(list(req))),
    create:wrap((req,a)=>service.create(a,req.body)),edit:wrap((req,a)=>service.edit(a,req.params.id,req.body)),review:wrap((req,a)=>service.review(a,req.params.id,req.body)),remove:wrap((req,a)=>service.remove(a,req.params.id,req.body)),
    stage:wrap((req,a)=>service.stage(a,req.body)),inspect:wrap(req=>service.inspectRelease(req.params.id)),publish:wrap((req,a)=>publisher.publish(a,req.params.id,req.body)),rollback:wrap((req,a)=>publisher.rollback(a,req.params.id,req.body)),reconcile:wrap(()=>publisher.reconcile()),geminiDraft:wrap((req,a)=>gemini.generateDraft(a,req.body))
  });
}

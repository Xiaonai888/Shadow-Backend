import {createHash} from 'node:crypto';
import {DictionaryError,actor,uuid,revision,object} from './dictionaryValidation.js';
import {MANIFEST_KEY} from './dictionaryStaticStore.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail=(message,status=503,code='DICTIONARY_PUBLICATION_PENDING')=>new DictionaryError(message,status,code);
function parseManifest(record){if(!record)return null;let m;try{m=JSON.parse(record.bytes.toString('utf8'));}catch{throw fail('Existing dictionary manifest is invalid.');}
  if(m?.schema!==1||!Number.isSafeInteger(m.generation)||m.generation<1||typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/u.test(m.sha256)||!Number.isSafeInteger(m.byteLength)||m.byteLength<1||m.byteLength>8*1024*1024||m.objectKey!==`smart-dictionary/releases/${m.releaseId}/${m.sha256}.json`)throw fail('Existing dictionary manifest is invalid.');uuid(m.releaseId);return m;
}
function manifest(a,generation){return {schema:1,generation,releaseId:a.releaseId,sha256:a.sha256,byteLength:a.byteLength,objectKey:a.objectKey};}
function matches(a,b){return a&&b&&['schema','generation','releaseId','sha256','byteLength','objectKey'].every(k=>a[k]===b[k]);}
export function createDictionaryPublisher({repository,service,store}){
  if(!repository?.state||!repository?.activate||!service?.getArtifact||!store?.read||!store?.write)throw Error('Dictionary publisher dependencies required');
  async function ensureArtifact(a){let existing=await store.read(a.objectKey);if(!existing){await store.write(a.objectKey,a.bytes);existing=await store.read(a.objectKey);}if(!existing||existing.bytes.length!==a.byteLength||hash(existing.bytes)!==a.sha256)throw fail('Immutable release verification failed.');}
  // DB activation is the desired state; the public pointer is reconciled with a
  // monotonic generation and R2 conditional writes, even across backend replicas.
  async function reconcile(){for(let attempt=0;attempt<5;attempt++){
    const state=await repository.state(),g=revision(state.generation),id=state.active_release_id;
    const old=await store.read(MANIFEST_KEY),previous=parseManifest(old);
    if(!id){if(previous)throw fail('Database and static manifest disagree.');return {status:'empty',generation:g,releaseId:null};}
    if(g<1)throw fail('Invalid active generation.');
    if(previous&&previous.generation>g)continue;
    const a=await service.getArtifact(uuid(id));await ensureArtifact(a);const next=manifest(a,g);
    if(previous?.generation===g&&!matches(previous,next))throw fail('Static manifest generation conflict.');
    const current=await repository.state();if(current.generation!==g||current.active_release_id!==id)continue;
    if(!matches(previous,next)){const written=await store.write(MANIFEST_KEY,Buffer.from(JSON.stringify(next)+'\n'),{etag:old?.etag??null});if(!written)continue;}
    const observed=parseManifest(await store.read(MANIFEST_KEY)),latest=await repository.state();
    if(matches(observed,next)&&latest.generation===g&&latest.active_release_id===id)return {status:'published',...next};
  }throw fail('Publication pending. Retry reconciliation.');}
  async function publish(admin,id,input,{rollback=false}={}){const who=actor(admin),releaseId=uuid(id),expected=revision(object(input).expectedGeneration);const state=await repository.state();if(state.generation!==expected)throw fail('Dictionary changed. Reload before retrying.',409,'DICTIONARY_CONFLICT');
    // Verify immutable bytes before committing DB activation. A failed manifest write
    // after activation is recoverable via reconcile, not a reason to revert SQL blindly.
    const artifact=await service.getArtifact(releaseId);await ensureArtifact(artifact);
    const activation=await repository.activate(who,releaseId,expected,rollback);
    try{return {activation,publication:await reconcile()};}catch{return {activation,publication:{status:'pending',message:'Database activated; static publication pending. Retry reconcile.'}};}
  }
  async function status(){const state=await repository.state();try{const current=parseManifest(await store.read(MANIFEST_KEY));return {state,publication:!state.active_release_id&&!current?'empty':current?.releaseId===state.active_release_id&&current?.generation===state.generation?'published':'pending',manifest:current};}catch{return {state,publication:'unavailable',manifest:null};}}
  return Object.freeze({publish:(a,id,x)=>publish(a,id,x),rollback:(a,id,x)=>publish(a,id,x,{rollback:true}),reconcile,status});
}

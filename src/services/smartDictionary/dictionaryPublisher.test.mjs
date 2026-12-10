import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReleaseArtifact} from './dictionaryRelease.js';
import {createDictionaryPublisher} from './dictionaryPublisher.js';
import {createDictionaryGemini} from './dictionaryGemini.js';
import {createDictionaryAdminHandlers} from './dictionaryAdminHandlers.js';
const id='00000000-0000-4000-8000-000000000001',id2='00000000-0000-4000-8000-000000000002';
const empty=()=>({allowedWords:[],corrections:[],grammarRules:[]});
const artifact=(id,rev=0)=>buildReleaseArtifact({releaseId:id,draftRevision:rev,payload:{schema:1,km:empty(),en:{...empty(),allowedWords:['Shadow']}}});
function fixture() {
  const state = { generation: 0, active_release_id: null, draft_revision: 0 };
  const history = new Set();
  const repository = {
    async state() { return {...state}; },
    async activate(admin, id, expected, rollback) {
      assert.equal(admin, 'owner');
      assert.equal(expected, state.generation);
      if (rollback && !history.has(id)) throw Error('Not previously published');
      history.add(id);
      if (state.active_release_id !== id) {
        state.active_release_id = id;
        state.generation++;
      }
      return {releaseId: id, generation: state.generation};
    }
  };
  const service = { async getArtifact(id) { return artifact(id); } };
  const publisher = createDictionaryPublisher({repository, service});
  return {state, repository, service, publisher};
}

test('Supabase dictionary starts empty', async () => {
  const f = fixture();
  const result = await f.publisher.status();
  assert.equal(result.publication, 'empty');
  assert.equal(result.manifest, null);
});

test('publishes directly through Supabase', async () => {
  const f = fixture();
  const result = await f.publisher.publish('owner', id, {expectedGeneration: 0});
  assert.equal(result.publication.status, 'published');
  assert.equal(result.publication.generation, 1);
  assert.equal(f.state.active_release_id, id);
  assert.equal(result.publication.sha256, artifact(id).sha256);
  assert.equal(result.publication.byteLength, artifact(id).byteLength);
  assert.equal(Object.hasOwn(result.publication, 'objectKey'), false);
  const status = await f.publisher.status();
  assert.equal(status.publication, 'published');
  assert.deepEqual(status.manifest, {
    schema: 1, generation: 1, releaseId: id,
    sha256: artifact(id).sha256, byteLength: artifact(id).byteLength
  });
});

test('invalid dictionary blocks activation', async () => {
  const f = fixture();
  f.service.getArtifact = async () => { throw Error('Invalid dictionary'); };
  await assert.rejects(f.publisher.publish('owner', id, {expectedGeneration: 0}), /Invalid dictionary/);
  assert.equal(f.state.generation, 0);
  assert.equal(f.state.active_release_id, null);
});

test('rollback advances dictionary generation', async () => {
  const f = fixture();
  await f.publisher.publish('owner', id, {expectedGeneration: 0});
  await f.publisher.publish('owner', id2, {expectedGeneration: 1});
  const result = await f.publisher.rollback('owner', id, {expectedGeneration: 2});
  assert.equal(result.publication.generation, 3);
  assert.equal(result.publication.releaseId, id);
  assert.equal(f.state.active_release_id, id);
});

test('rejects stale dictionary generation', async () => {
  const f = fixture();
  await f.publisher.publish('owner', id, {expectedGeneration: 0});
  await assert.rejects(f.publisher.publish('owner', id2, {expectedGeneration: 0}), error => error.status === 409);
  assert.equal(f.state.active_release_id, id);
});

test('reconcile only reads Supabase publication', async () => {
  const f = fixture();
  await f.publisher.publish('owner', id, {expectedGeneration: 0});
  f.repository.activate = async () => { throw Error('Unexpected write'); };
  const result = await f.publisher.reconcile();
  assert.equal(result.status, 'published');
  assert.equal(result.generation, 1);
  assert.equal(result.releaseId, id);
});

test('Gemini disabled by default; validated suggestion creates draft only',async()=>{let call;const service={state:async()=>({draft_revision:0}),createGeneratedDraft:async(...a)=>{call=a;return {status:'draft'};}};const input={expectedRevision:0,language:'en',kind:'correction',source:'recieve'};const env={SHADOW_DICTIONARY_GEMINI_ENABLED:'true',SHADOW_DICTIONARY_GEMINI_MODEL:'gemini-test',SHADOW_DICTIONARY_GEMINI_API_KEY:'fixture'};const fetcher=async(url,request)=>{assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');assert.equal(request.headers['x-goog-api-key'],'fixture');return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({accepted:true,source:'recieve',replacement:'receive',safe:true})}]}}]}));};assert.equal(createDictionaryGemini({service,env:{}}).status().enabled,false);await assert.rejects(createDictionaryGemini({service,env:{},fetcher}).generateDraft('owner',input));await createDictionaryGemini({service,env,fetcher}).generateDraft('owner',input);assert.equal(call[0],'owner');assert.equal(call[1].replacement,'receive');assert.equal(call[1].safe,false);assert.equal(call[2],'gemini');});
test('Gemini rejects invalid suggestion without saving',async()=>{let saved=false;const service={state:async()=>({draft_revision:0}),createGeneratedDraft:async()=>{saved=true;}};const g=createDictionaryGemini({service,env:{SHADOW_DICTIONARY_GEMINI_ENABLED:'true',SHADOW_DICTIONARY_GEMINI_MODEL:'gemini-test',SHADOW_DICTIONARY_GEMINI_API_KEY:'fixture'},fetcher:async()=>new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"accepted":true,"source":"other","replacement":"receive"}'}]}}]}))});await assert.rejects(g.generateDraft('owner',{expectedRevision:0,language:'en',kind:'correction',source:'recieve'}));assert.equal(saved,false);});
test('admin handlers deny non-owner and never trust request identity',async()=>{let passed;const h=createDictionaryAdminHandlers({service:{create:(a,x)=>{passed=a;return x;}},publisher:{},gemini:{}});function res(){return {set(){},status(n){this.code=n;return this;},json(b){this.body=b;return b;}};}const denied=res();await h.create({admin:{role:'staff',admin_id:'staff'},body:{admin:'fake'}},denied);assert.equal(denied.code,403);const ok=res();await h.create({admin:{role:'owner',admin_id:'real'},body:{admin:'fake'}},ok);assert.equal(passed,'real');assert.equal(ok.body.ok,true);});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createFacebookCredentials} from './facebookCredentials.js';
import {createContentRuntime} from './runtime.js';
const id='12345678-1234-1234-1234-123456789abc';
const row={id,external_id:'123',token_ciphertext:'cipher',token_expires_at:null,status:'connected',promotion_language:'ja'};
function fixture(patch={}){let filters={},calls=0;const db={from(){return {select(){return this},eq(k,v){filters[k]=v;return this},async maybeSingle(){return {data:{...row,...patch}}}}},rpc(){throw Error('unexpected rpc')}};const resolve=createFacebookCredentials({db,decryptToken:(cipher,scope)=>{calls++;assert.equal(cipher,'cipher');assert.equal(scope.externalId,'123');return 'secret'}});return {db,resolve,filters,calls:()=>calls}}
test('scoped credentials for Japanese page',async()=>{const f=fixture();assert.equal((await f.resolve({connection_id:id,language:'ja'})).token,'secret');assert.deepEqual(f.filters,{id,owner_type:'admin',owner_id:'shadow',platform:'facebook',promotion_language:'ja'})});
for(const patch of [{status:'revoked'},{promotion_language:'en'},{token_expires_at:'2000-01-01'},{external_id:'bad'}])test('reject '+JSON.stringify(patch),async()=>{const f=fixture(patch);await assert.rejects(f.resolve({connection_id:id,language:'ja'}),{code:'AIC_CREDENTIALS'});assert.equal(f.calls(),0)});
test('runtime missing credentials never claims',async()=>{const f=fixture();const r=createContentRuntime({db:f.db,env:{ADMIN_AI_CONTENT_ENABLED:'true',ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED:'true'}});assert.deepEqual(await r.publishTick(),{skipped:true})});
test('runtime default off never claims',async()=>{const f=fixture();const r=createContentRuntime({db:f.db,env:{ADMIN_AI_CONTENT_ENABLED:'true',SOCIAL_META_GRAPH_VERSION:'v25.0'},decryptToken:()=> 'secret'});assert.deepEqual(await r.publishTick(),{skipped:true})});

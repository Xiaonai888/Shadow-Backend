import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowQaManagement} from './shadowQaManagement.service.js'
import {createShadowQaAdminHandlers} from './shadowQaAdminHandlers.js'

const entry={id:'11111111-1111-4111-8111-111111111111',scope:'general',language:'en',question:'How to start?',variants:[],answer_kind:'informational',answer:'Create an account.',live_topic:null}
const query={scope:entry.scope,language:entry.language,question:entry.question,mode:'full_knowledge'}
const approved={id:'start',scope:entry.scope,language:entry.language,question:entry.question,expected_kind:'answer',accepted_answers:[entry.answer],critical:true}
function setup(){let version=1,entries=[entry],reads=0,writes=0;const db={rpc(name,args){return {async abortSignal(){if(name==='shadow_ai_qa_read_v1'){reads++;return {data:{version,entries}}}if(name==='shadow_ai_qa_publish_v1'){writes++;version++;entries=args.p_entries;return {data:{ok:true,changed:true,version}}}throw Error('unexpected')}}}};const service=createShadowQaManagement({db,localAnswer:()=>({kind:'unknown',allow_knowledge:true}),loadApprovedCases:()=>[approved]});return {...service,reads:()=>reads,writes:()=>writes}}
function response(){return {code:200,headers:{},set(k,v){this.headers[k]=v;return this},status(v){this.code=v;return this},json(v){this.body=v;return this}}}
test('local test reads no database, full test reuses shared index',async()=>{const x=setup();await x.management.test({...query,mode:'local_only'});assert.equal(x.reads(),0);await x.management.test(query);await x.management.test(query);assert.equal(x.reads(),1);assert.equal((await x.qaCache.getIndex()).version,1)})
test('successful publish invalidates shared index',async()=>{const x=setup();await x.management.test(query);await x.management.publish('owner',{expected_version:1,entries:[{...entry,variants:['How to register?']}]});assert.equal(x.writes(),1);assert.equal((await x.qaCache.getIndex()).version,2);assert.equal(x.reads(),3)})
test('missing document adapter fails closed',()=>{const x=setup();assert.throws(()=>x.management.wordPreview({}),{code:'SHADOW_AI_QA_UNAVAILABLE'})})
test('handler refuses absent admin and never reads database',async()=>{const x=setup(),res=response();await createShadowQaAdminHandlers(x).read({query:{}},res);assert.equal(res.code,401);assert.equal(x.reads(),0);assert.equal(res.headers['Cache-Control'],'private, no-store')})
test('handler accepts authenticated read and returns no-store',async()=>{const x=setup(),res=response();await createShadowQaAdminHandlers(x).read({admin:{admin_id:'owner'},query:{}},res);assert.equal(res.body.ok,true);assert.equal(res.body.version,1)})
test('handler rejects invalid query without DB access',async()=>{const x=setup(),res=response();await createShadowQaAdminHandlers(x).history({admin:{admin_id:'owner'},query:{limit:'999'}},res);assert.equal(res.code,400);assert.equal(x.reads(),0)})
test('failed gate returns safe error without writing',async()=>{const x=setup(),res=response();await createShadowQaAdminHandlers(x).publish({admin:{admin_id:'owner'},body:{expected_version:1,entries:[]}},res);assert.equal(res.code,409);assert.deepEqual(res.body,{ok:false,code:'SHADOW_AI_QA_REGRESSION'});assert.equal(x.writes(),0)})

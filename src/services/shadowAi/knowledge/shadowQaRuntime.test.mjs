import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createShadowQaRuntime } from './shadowQaRuntime.service.js'
import { registerShadowQaRoutes,shadowQaOwner,shadowQaJsonLimit,createShadowQaWordUpload } from './shadowQaRouteConfig.js'
import { interpretShadowLocalFollowup } from '../local/shadowLocalFollowup.js'

const res=()=>Object.assign(new EventEmitter(),{statusCode:200,set(){return this},status(n){this.statusCode=n;return this},json(data){this.body=data;return this}})
const admin={admin_id:'owner',role:'owner'}
const entry={id:'11111111-1111-4111-8111-111111111111',scope:'general',language:'en',question:'Where is the guide?',variants:[],answer_kind:'informational',answer:'Read the guide.',live_topic:null}
const qaCase={id:'guide',scope:'general',language:'en',question:entry.question,expected_kind:'answer',accepted_answers:[entry.answer],critical:true}
function setup({pause}={}){
  let reads=0,writes=0,version=1,entries=[entry],cases=[qaCase],datasetVersion=1
  const db={rpc(name,args){return {async abortSignal(){
    if(name==='shadow_ai_qa_read_v1'){reads++;return {data:{version,entries}}}
    if(name==='shadow_ai_qa_approved_cases_read_v1'){if(pause)await pause;return {data:{version:datasetVersion,cases}}}
    if(name==='shadow_ai_qa_approved_cases_publish_v1'){datasetVersion++;cases=args.p_cases;return {data:{ok:true,version:datasetVersion,changed:true}}}
    if(name==='shadow_ai_qa_publish_v1'){writes++;version++;entries=args.p_entries;return {data:{ok:true,version,changed:true}}}
    throw Error('unexpected RPC')
  }}}}
  return {...createShadowQaRuntime({db,understandReader:interpretShadowLocalFollowup}),reads:()=>reads,writes:()=>writes}
}
test('runtime reuses cache, local mode does not read QA DB',async()=>{
  const s=setup(),query={scope:'general',language:'en',question:entry.question}
  assert.equal((await s.management.test({...query,mode:'local_only'})).kind,'unknown');assert.equal(s.reads(),0)
  for(let i=0;i<2;i++)assert.equal((await s.management.test({...query,mode:'full_knowledge'})).answer,entry.answer)
  assert.equal(s.reads(),1);assert.equal(s.writes(),0)
})
test('approved dataset requires authenticated owner to replace',async()=>{
  const s=setup(),a=res(),b=res(),c=res()
  await s.handlers.replaceApprovedCases({body:{expected_version:1,cases:[]}},a);assert.equal(a.statusCode,401)
  await s.handlers.replaceApprovedCases({admin:{admin_id:'staff',role:'staff'},body:{expected_version:1,cases:[]}},b);assert.equal(b.statusCode,403)
  await s.handlers.readApprovedCases({admin,query:{}},c);assert.equal(c.body.cases.length,1)
})
test('dataset updates cannot interleave publish in same instance',async()=>{
  let release;const pause=new Promise(r=>{release=r}),s=setup({pause})
  const pending=s.management.publish('owner',{expected_version:1,entries:[{...entry,variants:['Guide?']}]})
  const a=res();await s.handlers.replaceApprovedCases({admin,body:{expected_version:1,cases:[]}},a);assert.equal(a.statusCode,429)
  release();assert.equal((await pending).regression.case_count,19);assert.equal(s.writes(),1)
  const b=res();await s.handlers.replaceApprovedCases({admin,body:{expected_version:1,cases:[]}},b);assert.equal(b.body.version,2)
})
test('route registration guards all endpoints and puts auth before upload',()=>{
  const routes=[],router={use(){},get(...args){routes.push(['get',...args])},post(...args){routes.push(['post',...args])},put(...args){routes.push(['put',...args])}}
  const rateLimit=o=>Object.assign(()=>{}, {limit:o.limit}),requireAdminPermission=permission=>Object.assign(()=>{},{permission}),wordUpload=()=>{}
  const names=['read','version','history','preview','publish','rollback','test','batch','academyPreview','wordPreview','readApprovedCases','replaceApprovedCases']
  const handlers=Object.fromEntries(names.map(n=>[n,()=>{}]))
  registerShadowQaRoutes({router,rateLimit,ipKeyGenerator:x=>x,requireAdminPermission,wordUpload,handlers})
  assert.equal(routes.length,12)
  for(const [, ,edge,auth] of routes){assert.equal(edge.limit,30);assert.match(auth.permission,/^system_control\.(view|manage)$/u)}
  const word=routes.find(r=>r[1]==='/word/preview');assert.equal(word[3].permission,'system_control.manage');assert.equal(word[4].limit,3);assert.equal(word[5],wordUpload)
  for(const row of routes.filter(r=>r[0]==='put'||r[1]==='/knowledge/rollback'))assert.equal(row[4],shadowQaOwner)
})
test('owner and JSON input guards fail closed',()=>{
  let passed=0;const next=()=>passed++
  const a=res();shadowQaOwner({admin:{role:'admin'}},a,next);assert.equal(a.statusCode,403)
  shadowQaOwner({admin},res(),next)
  const b=res();shadowQaJsonLimit({is:()=>true,body:{large:'x'.repeat(800000)}},b,next);assert.equal(b.statusCode,413)
  shadowQaJsonLimit({is:()=>true,body:{question:'hello'}},res(),next);assert.equal(passed,2)
})
test('upload limits and concurrent requests are bounded',()=>{
  let settings,parseDone;const multer=options=>{settings=options;return {single(field){assert.equal(field,'file');return (req,response,cb)=>{parseDone=()=>{req.file={};cb()}}}}};multer.memoryStorage=()=>({})
  const upload=createShadowQaWordUpload({multer});assert.equal(settings.limits.fileSize,2097152);assert.equal(settings.limits.parts,5)
  let passed=0;const first=res(),second=res();upload({is:()=>true},first,()=>passed++);upload({is:()=>true},second,()=>passed++);assert.equal(second.statusCode,429)
  parseDone();assert.equal(passed,1);first.emit('finish');const third=res();upload({is:()=>true},third,()=>passed++);parseDone();assert.equal(passed,2);third.emit('close')
})

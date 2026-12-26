import test from 'node:test'
import assert from 'node:assert/strict'
import {createGrowthApiRuntime} from './growthApiRuntime.js'
import {createGrowthApiHandlers} from './growthApi.controller.js'
import {requireGrowthApiAdmin,parsePeriodQuery,parseLimitQuery,
  parseProposal,parseDecision,growthHttpError} from './growthApiValidation.js'
import {registerAdminGrowthRoutes} from '../routes/adminGrowthAnalysis.routes.js'

const now=Date.parse('2026-12-26T08:00:00Z')
const clock=()=>now
const admin={admin_id:'owner-123',role:'owner',status:'active',has_all_permissions:true,session:{id:'session'}}
const report={period:'daily',end:'2026-12-25',status:'observed',diagnosis:{issues:[
  {id:'decline_active_readers',metric:'active_readers',current:50,previous:100}
]}}
const noop=()=>{}
function response(){let statusCode=200,body,headers={};return {get statusCode(){return statusCode},get body(){return body},get headers(){return headers},headersSent:false,
  set(name,value){headers[name]=value;return this},status(v){statusCode=v;return this},json(v){body=v;this.headersSent=true;return this}}}
function fakeRuntime(overrides={}){const called=[];const runtime={
  report:async(p,end)=>{called.push(['report',p,end]);return report},
  advisor:async(p,end)=>{called.push(['advisor',p,end]);return {report,advice:[]}},
  exportReport:x=>JSON.stringify({period:x.period}),
  retention:{measure:async day=>({target_date:day})},
  memory:async limit=>[{problem_key:'daily:decline_active_readers',limit}],
  propose:async value=>{called.push(['propose',value]);return {action_id:'verified-server-side'}},
  actions:{list:async({limit})=>[{limit}],get:async({id})=>({id}),decide:async x=>x,
    begin:async x=>x,submitForVerification:async x=>x,recordVerification:async x=>x,
    close:async x=>x,cancel:async x=>x},...overrides};
  return {runtime,called}
}

test('strict owner/admin permission; staff and spoofed unverified role denied',()=>{
  for(const value of [{role:'staff',status:'active',has_all_permissions:true,admin_id:'staff-1',session:{}},
    {role:'owner',status:'active',has_all_permissions:true,admin_id:'owner-123'},
    {role:'owner',status:'active',has_all_permissions:false,admin_id:'owner-123',session:{}}]){
    const res=response();let nextCalls=0
    requireGrowthApiAdmin({admin:value},res,()=>nextCalls++)
    assert.equal(res.statusCode,403);assert.equal(nextCalls,0)
  }
  const res=response();let nextCalls=0
  requireGrowthApiAdmin({admin},res,()=>nextCalls++);assert.equal(nextCalls,1)
})
test('bounds dates, limits, periods, proposal fields, and invalid body keys',()=>{
  assert.deepEqual(parsePeriodQuery({},clock),{period:'daily',end:'2026-12-25'})
  assert.equal(parseLimitQuery({limit:'30'}),30)
  assert.throws(()=>parseLimitQuery({limit:'31'}))
  assert.throws(()=>parseLimitQuery({limit:['5']}))
  assert.throws(()=>parsePeriodQuery({period:'century'},clock))
  assert.throws(()=>parsePeriodQuery({end:'2026-12-26'},clock))
  assert.throws(()=>parsePeriodQuery({end:'2026-01-01'},clock))
  assert.throws(()=>parseProposal({period:'daily',issue_id:'decline_active_readers',kind:'manual_review',summary:'Investigate a drop',current:999}))
  assert.throws(()=>parseDecision({decision:'approved',actor:'other'}))
  assert.throws(()=>parseDecision({decision:'rejected',note:'too short'}))
})
test('stable HTTP error codes without secrets',()=>{
  let x=growthHttpError(Object.assign(Error('secret'),{code:'GROWTH_ACTION_STATE_CONFLICT',stage:'action_transition',dbCode:'23505'}))
  assert.equal(x.status,409);assert.equal(x.body.db_code,'23505')
  x=growthHttpError(new Error('password=hunter2'))
  assert.equal(x.status,503);assert.equal(x.body.code,'GROWTH_INTERNAL_ERROR')
  assert.doesNotMatch(JSON.stringify(x),/hunter2/)
})
test('read handler uses completed date and does not write or capture data',async()=>{
  const {runtime,called}=fakeRuntime()
  const handlers=createGrowthApiHandlers({runtime,clock,logger:{error:noop}})
  const res=response();await handlers.report({query:{period:'weekly'},admin},res)
  assert.equal(res.statusCode,200);assert.equal(res.body.data.period,'daily')
  assert.deepEqual(called,[['report','weekly','2026-12-25']])
  assert.equal(res.headers['Cache-Control'],'private, no-store')
})
test('invalid query refuses read without service call',async()=>{
  const {runtime,called}=fakeRuntime();const h=createGrowthApiHandlers({runtime,clock,logger:{error:noop}})
  const res=response();await h.report({query:{period:'bad'}},res)
  assert.equal(res.statusCode,400);assert.equal(called.length,0)
})
test('controller cannot fabricate a proposal from request supplied evidence',async()=>{
  const {runtime,called}=fakeRuntime();const h=createGrowthApiHandlers({runtime,clock,logger:{error:noop}})
  const res=response();await h.propose({body:{period:'daily',issue_id:'decline_active_readers',kind:'manual_review',summary:'Investigate reader loss',current:1}},res)
  assert.equal(res.statusCode,400);assert.equal(called.length,0)
})
test('runtime proposes only an issue in trusted current aggregate report',async()=>{
  let reports=0,proposed=0;const runtime=createGrowthApiRuntime({clock,services:{
    snapshots:{list:async()=>{throw Error('unused')}},
    reports:{report:async(period,end)=>{reports++;assert.equal(end,'2026-12-25');return report}},
    actions:{propose:async value=>{proposed++;assert.equal(value.issue.id,'decline_active_readers');return {status:'proposed'}}}
  }})
  const value=await runtime.propose({period:'daily',issue_id:'decline_active_readers',kind:'manual_review',summary:'Investigate reader loss'})
  assert.equal(value.status,'proposed');assert.equal(reports,1);assert.equal(proposed,1)
  await assert.rejects(runtime.propose({period:'daily',issue_id:'decline_registrations',kind:'manual_review',summary:'Investigate reader loss'}),e=>e.code==='GROWTH_ISSUE_NOT_OBSERVED')
  assert.equal(proposed,1)
})
test('runtime refuses proposal when report is partial',async()=>{
  const runtime=createGrowthApiRuntime({clock,services:{snapshots:{list:noop},reports:{report:async()=>({...report,status:'partial'})},actions:{propose:()=>assert.fail('must not write')}}})
  await assert.rejects(runtime.propose({period:'daily',issue_id:'decline_active_readers',kind:'manual_review',summary:'Investigate reader loss'}),e=>e.code==='GROWTH_REPORT_INCOMPLETE')
})
test('memory loads maximum 30 aggregate records with exact projected fields',async()=>{
  let columns,limitValue;const db={from(table){assert.equal(table,'shadow_growth_problem_memory');return {select(fields){columns=fields;return this},order(){return this},limit(n){limitValue=n;return Promise.resolve({data:[]})}}}}
  const runtime=createGrowthApiRuntime({db,clock,services:{snapshots:{list:noop},reports:{report:noop},actions:{},retention:{}}})
  assert.deepEqual(await runtime.memory(30),[])
  assert.equal(limitValue,30);assert.doesNotMatch(columns,/\*/)
})
test('memory database failure is visible and never returns empty success',async()=>{
  const db={from(){return {select(){return this},order(){return this},limit(){return Promise.resolve({data:null,error:{code:'42501'}})}}}}
  const runtime=createGrowthApiRuntime({db,clock,services:{snapshots:{list:noop},reports:{report:noop},actions:{},retention:{}}})
  await assert.rejects(runtime.memory(30),e=>e.code==='GROWTH_DB_FAILED'&&e.dbCode==='42501')
})
test('verification rejects actions that have not completed seven full subsequent days',async()=>{
  const db={from(table){assert.equal(table,'shadow_growth_action_center');return {select(){return this},eq(){return this},limit(){return this},maybeSingle:async()=>({data:{status:'awaiting_verification',problem_key:'daily:decline_active_readers',work_started_at:'2026-12-18T09:00:00Z',work_completed_at:'2026-12-24T09:00:00Z'}})}}}
  const runtime=createGrowthApiRuntime({db,clock,services:{snapshots:{list:()=>assert.fail('not enough days')},reports:{report:noop},actions:{},retention:{}}})
  await assert.rejects(runtime.evidenceReader({id:'foo',problem_key:'daily:decline_active_readers',metric:'active_readers'}),e=>e.code==='GROWTH_VERIFICATION_NOT_READY')
})
test('verification reads exact seven-day aggregate windows sequentially',async()=>{
  const calls=[]
  const db={from(){return {select(){return this},eq(){return this},limit(){return this},maybeSingle:async()=>({data:{status:'awaiting_verification',problem_key:'daily:decline_active_readers',work_started_at:'2026-12-01T02:00:00Z',work_completed_at:'2026-12-10T02:00:00Z'}})}}}
  const snaps={list:async({days,end})=>{calls.push([days,end]);const start=new Date(`${end}T00:00:00Z`);start.setUTCDate(start.getUTCDate()-6);return {snapshots:Array.from({length:7},(_,i)=>{const d=new Date(start);d.setUTCDate(d.getUTCDate()+i);return {date:d.toISOString().slice(0,10),reader_metrics:{active_readers:20}}})}}}
  const runtime=createGrowthApiRuntime({db,clock,services:{snapshots:snaps,reports:{report:noop},actions:{},retention:{}}})
  const v=await runtime.evidenceReader({id:'foo',problem_key:'daily:decline_active_readers',metric:'active_readers'})
  assert.deepEqual(calls,[[7,'2026-11-30'],[7,'2026-12-25']])
  assert.equal(v.baseline.observed_days,7);assert.equal(v.after.observed_days,7)
  assert.equal(v.baseline.mean,20)
})
test('route registration enforces pre-auth IP limiter before auth and per-admin limiter afterward',()=>{
  const routes=[];const router={get(path,...stack){routes.push({method:'GET',path,stack})},post(path,...stack){routes.push({method:'POST',path,stack})}}
  const rateLimit=config=>{const cb=()=>{};cb.limit=config.limit;return cb}
  const authenticate=()=>{}
  const {runtime}=fakeRuntime();registerAdminGrowthRoutes({router,rateLimit,authenticate,runtime,clock,logger:{error:noop}})
  assert.equal(routes.length,14)
  for(const r of routes){assert.equal(r.stack.length,5);assert.equal(r.stack[1],authenticate);assert.equal(r.stack[0].limit,r.method==='GET'?30:8);assert.equal(r.stack[3].limit,r.method==='GET'?30:8)}
  assert.equal(routes.filter(r=>r.path==='/actions/propose').length,1)
  assert.equal(routes.find(r=>r.path==='/actions/propose').method,'POST')
})
test('no route executes or mutates during registration',()=>{
  let calls=0;const router={get:()=>{calls++},post:()=>{calls++}}
  const {runtime}=fakeRuntime();registerAdminGrowthRoutes({router,rateLimit:()=>()=>{},authenticate:()=>{},runtime,clock})
  assert.equal(calls,14)
})

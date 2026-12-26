import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createGrowthActionCenter } from './actionCenter.service.js'
import { actionError, requireGrowthAdmin, normalizeProposal } from './actionApproval.js'
import { evaluateSolution } from './solutionVerification.js'

const ID='11111111-1111-4111-8111-111111111111'
const admin={admin_id:'admin-123',role:'admin',status:'active',has_all_permissions:true,session:{id:'verified'}}
const issue={id:'decline_active_readers',metric:'active_readers',current:70,previous:100}
const base={start:'2026-12-01',end:'2026-12-07',observed_days:7,expected_days:7,mean:70}
const workStartedAt='2026-12-08T01:00:00Z',workCompletedAt='2026-12-13T01:00:00Z'
const after={start:'2026-12-15',end:'2026-12-21',observed_days:7,expected_days:7,mean:90}
const opts={issue,period:'weekly',kind:'technical_investigation',summary:'Investigate observed reader decline without deploying changes'}
function fakeDb(){
  const rows=[];const calls=[]
  const db={
    rpc:async (name,args)=>{
      calls.push([name,args])
      if(name==='propose_shadow_growth_action_v1'){
        let r=rows.find(x=>x.problem_key===args.p_problem_key&&x.action_kind===args.p_kind)
        if(!r){r={action_id:ID,problem_key:args.p_problem_key,action_kind:args.p_kind,summary:args.p_summary,status:'proposed',version:1,verification:null,work_started_at:null,work_completed_at:null,created_at:'2026-12-26T00:00:00Z',updated_at:'2026-12-26T00:00:00Z'};rows.push(r)}
        return {data:{action_id:r.action_id,status:r.status,version:r.version},error:null}
      }
      if(name==='transition_shadow_growth_action_v1'){
        const r=rows.find(x=>x.action_id===args.p_action_id)
        if(!r)return {data:null,error:{code:'P0002',message:'GROWTH_ACTION_NOT_FOUND'}}
        if(r.status!==args.p_expected)return {data:null,error:{code:'40001',message:'GROWTH_ACTION_STATE_CONFLICT'}}
        r.status=args.p_next;r.version++
        if(args.p_next==='in_progress')r.work_started_at=workStartedAt
        if(args.p_next==='awaiting_verification')r.work_completed_at=workCompletedAt
        if(args.p_verification)r.verification=args.p_verification
        return {data:{action_id:r.action_id,status:r.status,version:r.version},error:null}
      }
      return {data:null,error:{code:'42883',message:'MISSING_RPC'}}
    },
    from(table){
      assert.equal(table,'shadow_growth_action_center')
      let id=null,count=30
      return {
        select(fields){assert.equal(fields.includes('*'),false);return this},
        eq(k,v){assert.equal(k,'action_id');id=v;return this},
        order(){return this},
        limit(value){count=value;return this},
        async maybeSingle(){return {data:rows.find(x=>x.action_id===id)||null,error:null}},
        then(resolve,reject){return Promise.resolve({data:rows.slice(0,count),error:null}).then(resolve,reject)},
      }
    },
  }
  return {db,rows,calls}
}
const make=(evidenceReader=async()=>({baseline:base,after}))=>{
  const storage=fakeDb();return {...storage,service:createGrowthActionCenter({...storage,evidenceReader})}
}

test('owner and authenticated admin only, reject staff/inactive/browser claims',()=>{
  assert.equal(requireGrowthAdmin(admin),'admin-123')
  assert.equal(requireGrowthAdmin({...admin,role:'owner'}),'admin-123')
  for(const altered of [{role:'staff'},{status:'disabled'},{session:null},{has_all_permissions:false},{admin_id:'!'}])
    assert.throws(()=>requireGrowthAdmin({...admin,...altered}),{code:'GROWTH_ADMIN_REQUIRED'})
  assert.throws(()=>requireGrowthAdmin({role:'admin',admin_id:'admin-123'}),{code:'GROWTH_ADMIN_REQUIRED'})
})
test('proposal keys derive from Batch06 issue, never arbitrary',()=>{
  assert.deepEqual(normalizeProposal(opts),{problem_key:'weekly:decline_active_readers',kind:'technical_investigation',summary:opts.summary})
  assert.throws(()=>normalizeProposal({...opts,issue:{...issue,metric:'wallets'}}))
  assert.throws(()=>normalizeProposal({...opts,kind:'execute_sql'}))
  assert.throws(()=>normalizeProposal({...opts,summary:'short'}))
})
test('propose is idempotent and creates only unapproved work',async()=>{
  const {service,rows,calls}=make()
  const first=await service.propose(opts),second=await service.propose(opts)
  assert.deepEqual(first,second);assert.equal(first.status,'proposed');assert.equal(rows.length,1)
  assert.equal(calls[0][0],'propose_shadow_growth_action_v1')
})
test('approve, run, measure and close; no execution is triggered',async()=>{
  const {service,rows,calls}=make()
  await service.propose(opts)
  assert.equal((await service.decide({id:ID,admin,decision:'approved'})).status,'approved')
  assert.equal((await service.begin({id:ID,admin})).status,'in_progress')
  assert.equal((await service.submitForVerification({id:ID,admin})).status,'awaiting_verification')
  const measured=await service.recordVerification({id:ID,admin})
  assert.equal(measured.verification.result,'observed_improvement')
  assert.equal(measured.verification.change_percent,28.57)
  assert.equal((await service.close({id:ID,admin,note:'Reviewed 7-day observations; no causal claim'})).status,'closed_improved')
  assert.equal(rows.length,1)
  assert.equal(calls.filter(c=>c[0]==='transition_shadow_growth_action_v1').length,5)
})
test('reject requires reason and is terminal at SQL level',async()=>{
  const {service}=make();await service.propose(opts)
  await assert.rejects(service.decide({id:ID,admin,decision:'rejected',note:'no'}),{code:'GROWTH_INVALID_NOTE'})
  const ended=await service.decide({id:ID,admin,decision:'rejected',note:'Not approved due to limited supporting evidence'})
  assert.equal(ended.status,'rejected')
})
test('role enforcement happens before database activity',async()=>{
  const {service,calls}=make()
  await assert.rejects(service.get({id:ID,admin:{...admin,role:'staff'}}),{code:'GROWTH_ADMIN_REQUIRED'})
  await assert.rejects(service.list({admin:{...admin,session:null}}),{code:'GROWTH_ADMIN_REQUIRED'})
  assert.equal(calls.length,0)
})
test('no arbitrary status transition via public service methods',async()=>{
  const {service,calls}=make()
  await service.propose(opts)
  await assert.rejects(service.begin({id:ID,admin}),{code:'GROWTH_ACTION_STATE_CONFLICT'})
  await assert.rejects(service.decide({id:ID,admin,decision:'deploy',note:'not allowed'}),{code:'GROWTH_INVALID_DECISION'})
  await assert.rejects(service.close({id:ID,admin,note:'Some lengthy explanation of investigation'}),{code:'GROWTH_ACTION_STATE_CONFLICT'})
  assert.equal(calls.length,2) // proposal + explicit expected-state failure
})
test('verification needs trusted evidenceReader and active awaiting state',async()=>{
  const {db}=fakeDb()
  const service=createGrowthActionCenter({db})
  await service.propose(opts)
  await service.decide({id:ID,admin,decision:'approved'})
  await service.begin({id:ID,admin});await service.submitForVerification({id:ID,admin})
  await assert.rejects(service.recordVerification({id:ID,admin}),{code:'GROWTH_EVIDENCE_READER_REQUIRED'})
})
test('missing evidence is explicitly inconclusive',()=>{
  const result=evaluateSolution({metric:'active_readers',workStartedAt,workCompletedAt,baseline:{...base,observed_days:3},after})
  assert.equal(result.result,'inconclusive')
  assert.equal(result.change_percent,null)
})
test('lack of improvement does not imply causal failure',()=>{
  const result=evaluateSolution({metric:'active_readers',workStartedAt,workCompletedAt,baseline:base,after:{...after,mean:72}})
  assert.equal(result.result,'no_observed_improvement')
  assert.equal(result.definition,'observed_signal_not_causal_proof')
})
test('overlapping evidence and 6-day windows rejected',()=>{
  assert.throws(()=>evaluateSolution({metric:'active_readers',workStartedAt,workCompletedAt,baseline:base,after:{...after,start:'2026-12-07',end:'2026-12-13'}}),{code:'GROWTH_EVIDENCE_OVERLAP'})
  assert.throws(()=>evaluateSolution({metric:'active_readers',workStartedAt,workCompletedAt,baseline:{...base,end:'2026-12-06'},after}),{code:'GROWTH_INVALID_EVIDENCE'})
})
test('list is capped and uses explicit projection',async()=>{
  const {service}=make();await service.propose(opts)
  const result=await service.list({admin,limit:20})
  assert.equal(result.length,1)
  await assert.rejects(service.list({admin,limit:100}),{code:'GROWTH_INVALID_LIMIT'})
})
test('cancel requires a verified actor and explanation',async()=>{
  const {service}=make();await service.propose(opts)
  await service.decide({id:ID,admin,decision:'approved'})
  await assert.rejects(service.cancel({id:ID,admin,note:''}),{code:'GROWTH_INVALID_NOTE'})
  assert.equal((await service.cancel({id:ID,admin,note:'Administrative cancellation after review'})).status,'cancelled')
})
test('database errors expose safe stage and code',async()=>{
  const storage=fakeDb()
  storage.db.rpc=async()=>({data:null,error:{code:'42501',message:'permission denied'}})
  const service=createGrowthActionCenter({db:storage.db})
  await assert.rejects(service.propose(opts),error=>error.code==='GROWTH_ACTION_DB_FAILED' && error.dbCode==='42501' && error.stage==='action_proposal')
})
test('SQL is growth-owned, least-privilege and never includes auto execution',()=>{
  const sql=readFileSync(new URL('../../sql/growth_analysis_action_center_v1.sql',import.meta.url),'utf8')
  assert.match(sql,/ENABLE ROW LEVEL SECURITY/i)
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.transition_shadow_growth_action_v1/i)
  assert.match(sql,/REVOKE ALL ON public\.shadow_growth_action_center FROM PUBLIC, anon, authenticated, service_role/i)
  assert.doesNotMatch(sql,/DELETE\s+FROM\s+public\.(reader_daily_activity|users|purchases)/i)
  assert.doesNotMatch(sql,/CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER/i)
})

test('verification cannot use measurements gathered before work finished',()=>{
  assert.throws(()=>evaluateSolution({metric:'active_readers',workStartedAt,workCompletedAt,baseline:base,after:{...after,start:'2026-12-12',end:'2026-12-18'}}),{code:'GROWTH_VERIFICATION_OUT_OF_PERIOD'})
})

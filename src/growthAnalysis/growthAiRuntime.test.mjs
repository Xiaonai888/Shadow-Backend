import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createGrowthAiRuntime} from './growthAiRuntime.js'
import {createGrowthAiReportStorage,sanitizeGrowthAdvice} from './growthAiReportStorage.js'
import {createGrowthDailyJob} from './growthDailyJob.service.js'

const clock=()=>Date.parse('2026-12-27T02:00:00Z')
const target='2026-12-26'
const env={SHADOW_GROWTH_AI_ENABLED:'true',SHADOW_GROWTH_AI_MODEL:'test-model',OPENAI_API_KEY:'test-secret'}
const issue={id:'decline_active_readers',metric:'active_readers',current:50,previous:100}
const report={period:'daily',end:target,status:'observed',diagnosis:{issues:[issue]}}
const advice=()=>[{issue_id:issue.id,priority:'high',evidence:{user_id:'PRIVATE'},
  recommendation:'Inspect reader traffic',confidence:'observed_signal',requires_approval:true}]
function fakeDb(){
  const rows=new Map()
  const calls=[]
  const rpc=(fn,args)=>{
    calls.push(fn)
    if(fn==='claim_shadow_growth_ai_report_v1'){
      if(rows.has(args.p_day))return Promise.resolve({data:false,error:null})
      rows.set(args.p_day,{target_day:args.p_day,status:'running',token:args.p_token,
        source:null,advice:null,error_code:null,attempted_at:'2026-12-27T02:00:00Z',finished_at:null})
      return Promise.resolve({data:true,error:null})
    }
    if(fn==='finish_shadow_growth_ai_report_v1'){
      const r=rows.get(args.p_day)
      if(!r||r.token!==args.p_token||r.status!=='running')return Promise.resolve({data:false,error:null})
      Object.assign(r,{status:args.p_status,source:args.p_source,advice:args.p_advice,
        error_code:args.p_error_code,finished_at:'2026-12-27T02:00:01Z'})
      return Promise.resolve({data:true,error:null})
    }
    return Promise.resolve({data:null,error:{code:'42883'}})
  }
  const from=table=>{
    assert.equal(table,'shadow_growth_ai_reports')
    const query={
      select(columns){assert.ok(!columns.includes('*'));return query},
      eq(field,value){assert.equal(field,'target_day');query.target=value;return query},
      limit(n){assert.equal(n,1);return query},
      async maybeSingle(){return {data:rows.get(query.target)??null,error:null}},
    }
    return query
  }
  return {db:{rpc,from},rows,calls}
}
function provider(){let calls=0;return {
  fetcher:async(url,opts)=>{calls++;assert.equal(url,'https://api.openai.com/v1/chat/completions')
    const payload=JSON.parse(opts.body)
    assert.doesNotMatch(JSON.stringify(payload),/PRIVATE|test-secret/)
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({advice:[{issue_id:issue.id,recommendation:'Inspect reader traffic'}]})}}]})}
  },get calls(){return calls}}
}

test('feature off: no DB setup, no network',async()=>{
  const a=createGrowthAiRuntime({env:{},clock})
  assert.deepEqual(await a.run(report),{status:'disabled'})
})
test('partial or empty report does not even claim',async()=>{
  const h=fakeDb(),p=provider()
  const a=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  assert.equal((await a.run({...report,status:'partial'})).status,'skipped')
  assert.equal((await a.run({...report,diagnosis:{issues:[]}})).status,'skipped')
  assert.equal(p.calls,0);assert.equal(h.calls.length,0)
})
test('first claim persists, subsequent process cannot buy same AI call',async()=>{
  const h=fakeDb(),p=provider()
  const a=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  assert.deepEqual(await a.run(report),{status:'completed',source:'ai',advice_count:1})
  const b=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  assert.equal((await b.run(report)).status,'already_claimed')
  assert.equal(p.calls,1)
  assert.deepEqual(h.calls,['claim_shadow_growth_ai_report_v1','finish_shadow_growth_ai_report_v1','claim_shadow_growth_ai_report_v1'])
  const stored=await createGrowthAiReportStorage({db:h.db,clock}).read(target)
  assert.equal(stored.status,'completed')
  assert.equal(stored.advice[0].requires_approval,true)
  assert.equal(stored.advice[0].evidence,undefined)
})
test('simultaneous jobs share one provider call and one durable claim',async()=>{
  const h=fakeDb(),p=provider()
  const a=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  const b=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  const r=await Promise.all([a.run(report),b.run(report)])
  assert.deepEqual(r.map(x=>x.status).sort(),['already_claimed','completed'])
  assert.equal(p.calls,1)
})
test('provider failure persists rule-based fallback, without retry',async()=>{
  const h=fakeDb()
  let calls=0
  const a=createGrowthAiRuntime({db:h.db,env,clock,fetcher:async()=>{calls++;throw Error('private key')}})
  assert.equal((await a.run(report)).status,'failed')
  const stored=await createGrowthAiReportStorage({db:h.db,clock}).read(target)
  assert.equal(stored.source,'rules')
  assert.equal(stored.error_code,'GROWTH_AI_PROVIDER_FAILED')
  assert.equal(stored.advice.length,1)
  assert.doesNotMatch(JSON.stringify(stored),/private key/)
  assert.equal((await createGrowthAiRuntime({db:h.db,env,clock}).run(report)).status,'already_claimed')
  assert.equal(calls,1)
})
test('database claim failure never invokes provider',async()=>{
  const h=fakeDb(),p=provider()
  h.db.rpc=()=>Promise.resolve({data:null,error:{code:'42501',message:'secret'}})
  const a=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  await assert.rejects(a.run(report),e=>e.code==='GROWTH_DB_FAILED'&&e.dbCode==='42501')
  assert.equal(p.calls,0)
})
test('only allowlisted aggregate advice reaches storage',()=>{
  assert.deepEqual(sanitizeGrowthAdvice(advice()),[{issue_id:issue.id,priority:'high',
    recommendation:'Inspect reader traffic',confidence:'observed_signal',requires_approval:true}])
  assert.throws(()=>sanitizeGrowthAdvice([{...advice()[0],issue_id:'user_123'}]),/GROWTH_AI_INVALID_ADVICE/)
  assert.throws(()=>sanitizeGrowthAdvice([advice()[0],advice()[0]]),/GROWTH_AI_INVALID_ADVICE/)
})
test('incomplete report, wrong date or bad config never starts provider',async()=>{
  const h=fakeDb(),p=provider()
  const a=createGrowthAiRuntime({db:h.db,env,clock,fetcher:p.fetcher})
  assert.equal((await a.run({...report,end:'2026-12-25'})).status,'skipped')
  assert.throws(()=>createGrowthAiRuntime({db:h.db,clock,env:{SHADOW_GROWTH_AI_ENABLED:'true'}}),/GROWTH_AI_CONFIG_REQUIRED/)
  assert.equal(p.calls,0)
})
test('daily job triggers opt-in AI once, preserves completed checkpoint',async()=>{
  let aiCalls=0,finishes=0
  const job=createGrowthDailyJob({clock,env,retentionEnabled:false,logger:{info(){},error(){}},services:{
    snapshots:{async capture(){return {status:'persisted',snapshot:{date:target}}}},
    reports:{async report(){return report}},
    memory:{async observe(){return 1}},
    checkpoint:{async claim(){return 'token'},async finish(){finishes++}},
    aiRuntime:{async run(value){assert.equal(value,report);aiCalls++;return {status:'completed'}}},
  }})
  const r=await job.runDue()
  assert.equal(r.status,'observed');assert.equal(r.ai,'completed')
  assert.equal(aiCalls,1);assert.equal(finishes,1)
  assert.equal((await job.runDue()).status,'already_attempted')
})
test('AI failure cannot turn healthy daily report into failed checkpoint',async()=>{
  let finishes=0
  const job=createGrowthDailyJob({clock,env,retentionEnabled:false,logger:{info(){},error(){}},services:{
    snapshots:{async capture(){return {status:'existing',snapshot:{date:target}}}},
    reports:{async report(){return report}},
    memory:{async observe(){return 1}},
    checkpoint:{async claim(){return 'token'},async finish(d,t,status){finishes++;assert.equal(status,'observed')}},
    aiRuntime:{async run(){throw Error('secret')}},
  }})
  const r=await job.runDue()
  assert.equal(r.status,'observed');assert.equal(r.ai,'failed');assert.equal(finishes,1)
  assert.doesNotMatch(JSON.stringify(r),/secret/)
})
test('migration has strict service-role grants and durable PK',()=>{
  const sql=readFileSync(new URL('../../sql/growth_analysis_ai_reports_v1.sql',import.meta.url),'utf8')
  assert.match(sql,/target_day date primary key/i)
  assert.match(sql,/on conflict\(target_day\) do nothing/i)
  assert.match(sql,/enable row level security/i)
  assert.match(sql,/grant execute on function public\.claim_shadow_growth_ai_report_v1\(date,uuid\) to service_role/i)
  assert.doesNotMatch(sql,/grant\s+.*\s+to\s+(anon|authenticated)\s*;/i)
})

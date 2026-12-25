import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminAutoPostWorker} from '../src/services/adminAutoPost/worker.service.js'
import {createAdminAutoPostPoller} from '../src/services/adminAutoPost/polling.service.js'
import {createAdminAutoPostStore} from '../src/services/adminAutoPost/store.service.js'
import {countAdminAutoPost} from '../src/services/adminAutoPost/diagnostics.service.js'
import {getPromotionSchedulerDiagnosticWindow,buildPromotionSchedulerDiagnosticHistory} from '../src/services/telegramPromotion/schedulerDiagnostics.service.js'

const windowMs=900000
const prefix='all.admin_auto_post.'
const snapshot=()=>{
  const from=Math.floor(Date.now()/windowMs)*windowMs
  return getPromotionSchedulerDiagnosticWindow(from,from+windowMs)
}
const read=()=>snapshot()?.counts||{}
const before=()=>read()
const delta=(old,key)=> (read()[prefix+key]||0)-(old[prefix+key]||0)
const expect=(old,values)=>{for(const [k,v] of Object.entries(values))assert.equal(delta(old,k),v,k)}
const uuid='11111111-1111-4111-8111-111111111111'
const job={postId:uuid,claimId:uuid,destinationId:'fb:'+uuid,platform:'facebook',language:'km',type:'page',content:'PRIVATE_PAYLOAD_MARKER',media:[],attempt:1}
const setup=({expiry=()=>0,claim=()=>null,finish=(j,o)=>({ok:true,state:o.outcome}),credentials=()=>({token:'PRIVATE_TOKEN_MARKER'}),publish=()=> 'PRIVATE_REMOTE_MARKER',enabled=()=>true}={})=>{
  let now=0
  const calls=[]
  const worker=createAdminAutoPostWorker({
    store:{expireClaims:async()=>{calls.push('expiry');return expiry()},claim:async()=>{calls.push('claim');return claim()},finish:async(j,o)=>{calls.push(['finish',o]);return finish(j,o)}},
    credentials:async j=>{calls.push('credentials');return credentials(j)},
    publish:async(...a)=>{calls.push('publish');return publish(...a)},
    enabled,clock:()=>now,onError:c=>calls.push(c)
  })
  return {worker,calls,at:n=>{now=n}}
}
test('idle claims and 120s expiry cache preserve actual calls',async()=>{
  const old=before(),f=setup()
  for(const now of [0,30000,90000,120000]){f.at(now);assert.equal(await f.worker.tick(),false)}
  assert.deepEqual(f.calls,['expiry','claim','claim','claim','expiry','claim'])
  expect(old,{'worker.tick':4,'worker.expiry.call':2,'worker.expiry.empty':2,'worker.expiry.cache_hit':2,'worker.claim.call':4,'worker.claim.empty':4,'worker.publish.call':0})
})
test('nonempty and failed expiry sweeps are not cached',async()=>{
  const old=before();let i=0
  const f=setup({expiry:()=>{if(++i===2)throw Error('PRIVATE_ERROR_MARKER');return i===1?2:0}})
  for(let n=0;n<4;n++)await f.worker.tick()
  assert.deepEqual(f.calls,['expiry','claim','expiry','AAP_WORKER_FAILED','expiry','claim','claim'])
  expect(old,{'worker.expiry.call':3,'worker.expiry.nonempty':1,'worker.expiry.error':1,'worker.expiry.empty':1,'worker.expiry.cache_hit':1,'worker.claim.call':3,'worker.error':1})
})
test('claim error distinguished from empty claim',async()=>{
  const old=before();const f=setup({claim:()=>{throw Error('PRIVATE_ERROR_MARKER')}})
  assert.equal(await f.worker.tick(),false)
  expect(old,{'worker.claim.call':1,'worker.claim.error':1,'worker.claim.empty':0,'worker.error':1,'worker.finish.call':0})
})
test('disabled, concurrent, and disabled-after-expiry ticks do not add calls',async()=>{
  const old=before()
  const disabled=setup({enabled:()=>false});assert.equal(await disabled.worker.tick(),false);assert.deepEqual(disabled.calls,[])
  let release,active=true
  const f=setup({enabled:()=>active,expiry:()=>new Promise(r=>release=r)})
  const pending=f.worker.tick()
  assert.equal(await f.worker.tick(),false)
  active=false;release(0);assert.equal(await pending,false)
  assert.deepEqual(f.calls,['expiry'])
  expect(old,{'worker.tick':3,'worker.disabled':1,'worker.busy':1,'worker.disabled_after_expiry':1,'worker.expiry.call':1,'worker.claim.call':0})
})
test('real store with mocked RPC: claimed and confirmed counters match actual calls',async()=>{
  const old=before(),rpc=[]
  const store=createAdminAutoPostStore({rpc:async(name,args)=>{
    rpc.push([name,args])
    return {data:name==='shadow_aap_expire_claims_v1'?0:name==='shadow_aap_claim_v1'?job:{ok:true,state:'published'}}
  }})
  const worker=createAdminAutoPostWorker({store,enabled:()=>true,credentials:async()=>({token:'PRIVATE_TOKEN_MARKER'}),publish:async()=> 'PRIVATE_REMOTE_MARKER'})
  assert.equal(await worker.tick(),true)
  assert.deepEqual(rpc.map(x=>x[0]),['shadow_aap_expire_claims_v1','shadow_aap_claim_v1','shadow_aap_finish_v1'])
  expect(old,{'worker.expiry.call':1,'worker.claim.call':1,'worker.claim.claimed':1,'worker.credentials.call':1,'worker.credentials.ok':1,'worker.publish.call':1,'worker.publish.ok':1,'worker.outcome.published':1,'worker.finish.call':1,'worker.finish.confirmed':1})
})
test('credential error and uncertain send are separated without changing outcome',async()=>{
  const old=before()
  const a=setup({claim:()=>job,credentials:()=>{throw Error('PRIVATE_ERROR_MARKER')}})
  const b=setup({claim:()=>job,publish:()=>{throw Error('PRIVATE_ERROR_MARKER')}})
  assert.equal(await a.worker.tick(),true);assert.equal(await b.worker.tick(),true)
  assert.equal(a.calls.at(-1)[1].outcome,'failed');assert.equal(b.calls.at(-1)[1].outcome,'unknown')
  expect(old,{'worker.credentials.error':1,'worker.publish.call':1,'worker.publish.error':1,'worker.outcome.failed':1,'worker.outcome.unknown':1,'worker.finish.confirmed':2})
})
test('stale finish not reported as confirmed; return behavior unchanged',async()=>{
  const old=before(),f=setup({claim:()=>job,finish:()=>({ok:false,state:'stale'})})
  assert.equal(await f.worker.tick(),true)
  expect(old,{'worker.finish.call':1,'worker.finish.stale':1,'worker.finish.confirmed':0,'worker.finish.error':0})
})
test('finish failure does not resend and unclassified finish is not confirmed',async()=>{
  const old=before();let claimed=false
  const f=setup({claim:()=>{if(claimed)return null;claimed=true;return job},finish:()=>{throw Error('PRIVATE_ERROR_MARKER')}})
  assert.equal(await f.worker.tick(),false);assert.equal(await f.worker.tick(),false)
  assert.equal(f.calls.filter(x=>x==='publish').length,1)
  const g=setup({claim:()=>job,finish:()=>undefined});assert.equal(await g.worker.tick(),true)
  expect(old,{'worker.finish.call':2,'worker.finish.error':1,'worker.finish.other':1,'worker.finish.confirmed':0,'worker.publish.call':2})
})
test('poller counts scheduled delays and wake without extra timers',async()=>{
  const old=before();const timers=new Map();let id=0,more=false
  const p=createAdminAutoPostPoller({tick:async()=>more,schedule:(fn,delay)=>{timers.set(++id,{fn,delay});return id},cancel:k=>timers.delete(k)})
  const run=async(delay)=>{assert.equal(timers.size,1);const [k,v]=[...timers][0];assert.equal(v.delay,delay);timers.delete(k);await v.fn()}
  assert.equal(p.wake(),false);p.start();p.start();await run(0);await run(30000);more=true;await run(60000);more=false;await run(1000);p.wake();await run(0);p.stop();assert.equal(timers.size,0)
  expect(old,{'poller.start':1,'poller.stop':1,'poller.wake.inactive':1,'poller.wake.idle':1,'poller.tick':5,'poller.tick.more':1,'poller.tick.no_more':4,'poller.schedule.immediate':2,'poller.schedule.active_1s':1,'poller.schedule.idle_30s':3,'poller.schedule.idle_60s':1})
})
test('busy wake survives thrown tick, stop clears scheduled timer',async()=>{
  const old=before();let timer,release
  const p=createAdminAutoPostPoller({tick:()=>new Promise((r,reject)=>release=reject),schedule:(fn,delay)=>{timer={fn,delay};return 1},cancel:()=>{timer=null},onError:()=>{}})
  p.start();const fn=timer.fn;timer=null;const pending=fn();p.wake();assert.equal(timer,null)
  release(Error('PRIVATE_ERROR_MARKER'));await pending;assert.equal(timer.delay,0);p.stop();assert.equal(timer,null)
  expect(old,{'poller.wake.busy':1,'poller.tick.error':1,'poller.schedule.immediate':2,'poller.tick.no_more':0})
})
test('existing snapshot and stored history roundtrip, fixed labels, no private values',()=>{
  const old=before()
  countAdminAutoPost('worker.tick')
  countAdminAutoPost('PRIVATE_TOKEN_MARKER')
  countAdminAutoPost('worker.tick.secret')
  const row=snapshot(),from=Date.parse(row.window_start),to=Date.parse(row.window_end)
  const stored=[{window_start:row.window_start,window_end:row.window_end,payload:{telegram_promotion_scheduler:JSON.parse(JSON.stringify(row))}}]
  const history=buildPromotionSchedulerDiagnosticHistory(stored,from,to)
  assert.equal(history.stored_windows,1);assert.equal(history.live_windows,0)
  assert.equal(history.counts[prefix+'worker.tick'],row.counts[prefix+'worker.tick'])
  expect(old,{'worker.tick':1})
  assert.equal(JSON.stringify(history).includes('PRIVATE_'),false)
  assert.equal(Object.keys(history.counts).some(k=>k.endsWith('.secret')),false)
  assert.equal(row.dropped_counter_updates,0)
})

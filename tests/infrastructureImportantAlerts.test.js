import test from 'node:test'
import assert from 'node:assert/strict'
import { createImportantAlerts, buildInfrastructureAlert } from '../src/services/infrastructureDiagnostics/importantAlerts.service.js'
const ids=['reader_domain','admin_domain','render_health','public_api','supabase_db','cdn_dns','cdn_delivery']
const now=Date.parse('2026-12-08T03:00:00Z')
function report(active=[], overrides={},durable=true){return {measured_at:new Date(now).toISOString(),probes:[...ids,'cdn_image'].map(id=>({id,status:'HEALTHY',...(id==='cdn_delivery'?{sample_count:3,healthy_count:3,failed_count:0,unknown_count:0}:{}),...(typeof overrides[id]==='string'?{status:overrides[id]}:overrides[id])})),history:{persistence:{status:durable?'HEALTHY':'UNKNOWN'},incidents:{active:active.map(check_id=>({check_id}))}},diagnosis:{findings:[]}}}
const env={SHADOW_INFRA_TELEGRAM_ENABLED:'true',TELEGRAM_BOT_TOKEN:'mock',TELEGRAM_ADMIN_CHAT_ID:'mock-chat'}
function fixture(options={}){const claims=[],sent=[];const a=createImportantAlerts({env,now:()=>now,claim:async e=>{claims.push(e);return true},send:async (t,o)=>{sent.push({t,o});return {ok:true}},...options});return {a,claims,sent}}
test('no alert on lone image failure',()=>assert.equal(buildInfrastructureAlert(report(['cdn_image'],{cdn_image:'FAILED'}),now).kind,'RECOVERY'))
test('requires durable active incident and currently failed critical probe',()=>{assert.equal(buildInfrastructureAlert(report([],{reader_domain:'FAILED'}),now),null);assert.equal(buildInfrastructureAlert(report(['reader_domain'],{reader_domain:'FAILED'},false),now),null);assert.equal(buildInfrastructureAlert(report(['reader_domain'],{reader_domain:'UNKNOWN'}),now),null);assert.equal(buildInfrastructureAlert(report(['reader_domain'],{reader_domain:'FAILED'}),now).kind,'OUTAGE')})
test('unknown critical check never reports recovery',()=>assert.equal(buildInfrastructureAlert(report([],{supabase_db:'UNKNOWN'}),now),null))
test('stale observation ignored',()=>assert.equal(buildInfrastructureAlert(report(),now+16*60000),null))
test('disabled never calls claim or sender',async()=>{const {a,claims,sent}=fixture({env:{}});await a.infrastructure(report());await a.login({});assert.equal(claims.length+sent.length,0)})
test('groups confirmed incident and suppresses repeated state locally',async()=>{const {a,sent}=fixture();let r=report(['reader_domain','public_api'],{reader_domain:'FAILED',public_api:'FAILED'});assert.equal((await a.infrastructure(r)).sent,true);assert.equal((await a.infrastructure(r)).code,'UNCHANGED');assert.equal(sent.length,1);assert.match(sent[0].t,/Reader website/);assert.match(sent[0].t,/Public story API/)})
test('persistent claim denial prevents send across instances',async()=>{const {a,sent}=fixture({claim:async()=>false});assert.equal((await a.infrastructure(report())).code,'SUPPRESSED');assert.equal(sent.length,0)})
test('claim failure retries on next observation; send failure does not auto retry',async()=>{let n=0;const {a}=fixture({claim:async()=>{if(n++===0)throw Error('private');return true},send:async()=>{throw Error('private')}});const r=report(['reader_domain'],{reader_domain:'FAILED'});assert.equal((await a.infrastructure(r)).code,'CLAIM_FAILED');assert.equal((await a.infrastructure(r)).code,'DELIVERY_UNCONFIRMED');assert.equal((await a.infrastructure(r)).code,'UNCHANGED')})
test('login sends sanitized device and no session or actor ID',async()=>{const {a,sent,claims}=fixture();await a.login({adminId:'private-admin',sessionId:'private-session',deviceId:'private-device',role:'owner',deviceLabel:'<Chrome>'});assert.match(sent[0].t,/&lt;Chrome&gt;/);assert(!sent[0].t.includes('private-'));assert.match(claims[0].scope,/^login_[a-f0-9]{64}$/)})
test('security alerts only selected types',async()=>{const {a,sent}=fixture();await a.security({adminId:'admin',alertType:'routine'});await a.security({adminId:'admin',alertType:'new_device_blocked'});assert.equal(sent.length,1)})
test('when external public owner is enabled, backend only reports database critical transitions',()=>{const options={externalOwnsPublic:true};assert.equal(buildInfrastructureAlert(report(['reader_domain'],{reader_domain:'FAILED'}),now,options).kind,'RECOVERY');const e=buildInfrastructureAlert(report(['supabase_db','reader_domain'],{supabase_db:'FAILED',reader_domain:'FAILED'}),now,options);assert.equal(e.kind,'OUTAGE');assert.match(e.text,/Database query/);assert(!e.text.includes('Reader website'))})
test('external owner environment switch prevents internal public outage send',async()=>{const {a,sent}=fixture({env:{...env,SHADOW_INFRA_EXTERNAL_ALERTS_ENABLED:'true'},claim:async e=>e.kind==='OUTAGE'});await a.infrastructure(report(['reader_domain'],{reader_domain:'FAILED'}));assert.equal(sent.length,0)})

const cdnFail={status:'FAILED',code:'CDN_MULTIPLE_IMAGES_FAILED',sample_count:3,healthy_count:0,failed_count:3,unknown_count:0}
test('confirmed multi-image incident participates in internal alerts',()=>{
  const e=buildInfrastructureAlert(report(['cdn_delivery'],{cdn_delivery:cdnFail}),now)
  assert.equal(e.kind,'OUTAGE');assert.match(e.text,/Multiple public story covers/)
  assert.equal(buildInfrastructureAlert(report([],{cdn_delivery:cdnFail}),now),null)
})
test('mixed or malformed CDN evidence cannot open or clear an incident',()=>{
  for(const bad of [{...cdnFail,healthy_count:1,failed_count:2},{...cdnFail,sample_count:1,failed_count:1},{...cdnFail,code:'HTTP_404'},{status:'UNKNOWN'}]){
    assert.equal(buildInfrastructureAlert(report(['cdn_delivery'],{cdn_delivery:bad}),now),null)
    assert.equal(buildInfrastructureAlert(report([],{cdn_delivery:bad}),now),null)
  }
  assert.equal(buildInfrastructureAlert(report(),now).kind,'RECOVERY')
})
test('external owner handles CDN failures without internal public notification',()=>{
  const r=report(['cdn_delivery'],{cdn_delivery:cdnFail})
  assert.equal(buildInfrastructureAlert(r,now,{externalOwnsPublic:true}).kind,'RECOVERY')
})

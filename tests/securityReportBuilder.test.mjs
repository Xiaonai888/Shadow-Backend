import test from 'node:test'
import assert from 'node:assert/strict'
import {buildGuardHealthReport,buildSecurityEventReport} from '../src/services/securityReports/securityReportBuilder.js'
import {retentionFor,GUARD_NAMES} from '../src/services/securityReports/reportPolicy.js'
const now=Date.parse('2026-12-07T20:00:00Z'), slot='2026-12-07T20:00Z'
const check={checked_at:now,expected_total:GUARD_NAMES.length,detected_total:GUARD_NAMES.length,startup_grace:false,anomaly:false,missing:[],unhealthy:[],unexpected:[],rejected_guard_reports:[]}
const snap=(overrides={})=>({started:true,last_check:{...check,...overrides}})
const health=(snapshot)=>buildGuardHealthReport({snapshot,slot,now})
const event=(extra={})=>({event_id:'event-1',source:'ips',type:'ips_defense_escalated',severity:'high',created_at:now,...extra})
test('healthy only means guard check, not vulnerability scan',()=>{const r=health(snap());assert.equal(r.status,'healthy');assert.match(r.summary,/not a vulnerability scan/);assert.equal(r.findingsCount,0);assert.equal(r.expiresAt,'2026-12-14T20:00:00.000Z')})
test('unavailable, stopped or stale is partial',()=>{for(const s of [null,{started:false,last_check:check},snap({checked_at:now-120001}),snap({checked_at:now+1}),snap({startup_grace:true}),snap({unhealthy:null})])assert.equal(health(s).status,'partial')})
test('guard anomaly holds retention and does not leak raw details',()=>{const r=health(snap({anomaly:true,unhealthy:[{guard:'ips',reason:'SECRET_ABC'},{guard:'ips',reason:'SECRET_ABC'}]}));assert.equal(r.status,'critical');assert.equal(r.findingsCount,1);assert.equal(r.retentionHeld,true);assert.ok(!JSON.stringify(r).includes('SECRET_ABC'))})
test('unexpected name redacted; inconsistent counts not healthy',()=>{const r=health(snap({unexpected:[{guard:'SECRET_ABC'}],detected_total:8}));assert.equal(r.status,'critical');assert.ok(!JSON.stringify(r).includes('SECRET_ABC'))})
test('reported anomaly without details remains critical',()=>assert.equal(health(snap({anomaly:true})).status,'critical'))
test('slot IDs deterministic; invalid/future slot rejected',()=>{assert.equal(health(snap()).id,health(snap({anomaly:true})).id);for(const s of ['invalid','2026-02-30T00:00Z','2026-12-07T20:01Z'])assert.throws(()=>buildGuardHealthReport({snapshot:snap(),slot:s,now}))})
test('event high and critical use compatible report status',()=>{assert.equal(buildSecurityEventReport(event()).status,'warning');assert.equal(buildSecurityEventReport(event({severity:'critical'})).status,'critical')})
test('ordinary events and invalid event ignored',()=>{for(const e of [null,event({severity:'info'}),event({created_at:NaN}),event({event_id:''})])assert.equal(buildSecurityEventReport(e),null)})
test('unknown critical signal retained without arbitrary text',()=>{const r=buildSecurityEventReport(event({source:'SECRET_ABC',type:'SECRET_ABC',severity:'critical',payload:{token:'SECRET_ABC'}}));assert.equal(r.status,'critical');assert.equal(r.source,'unknown');assert.ok(!JSON.stringify(r).includes('SECRET_ABC'))})
test('event idempotency and sensitive input not exposed',()=>{const e=event({event_id:'SECRET_ABC',payload:{token:'SECRET_ABC'}});const a=buildSecurityEventReport(e),b=buildSecurityEventReport(e);assert.deepEqual(a,b);assert.notEqual(a.id,buildSecurityEventReport(event()).id);assert.ok(!JSON.stringify(a).includes('SECRET_ABC'));assert.equal(a.retentionHeld,true)})
test('retention respects severity and monthly summary',()=>{assert.equal(retentionFor({status:'warning',type:'security_event',finishedAtMs:now}).expiresAt,'2027-06-05T20:00:00.000Z');assert.equal(retentionFor({status:'completed',type:'monthly_summary',finishedAtMs:now}).expiresAt,'2027-12-07T20:00:00.000Z');assert.throws(()=>retentionFor({status:'running',finishedAtMs:now}))})

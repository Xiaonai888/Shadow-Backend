import test from 'node:test'
import assert from 'node:assert/strict'
import {createSecurityReportDailyCollector} from '../src/services/securityReports/securityReportDailyCollector.js'
import {inspectSecurityReportMetadata} from '../src/services/securityReports/securityReportMetadataChecks.js'
import {createSecurityReportMetadataReader} from '../src/services/securityReports/securityReportMetadataReader.js'
import {GUARD_NAMES} from '../src/services/securityReports/reportPolicy.js'
const now=Date.parse('2026-12-08T03:00:00Z')
const snapshot=()=>({started:true,last_check:{checked_at:now,startup_grace:false,anomaly:false,expected_total:GUARD_NAMES.length,detected_total:GUARD_NAMES.length,missing:[],unhealthy:[],unexpected:[],rejected_guard_reports:[]}})
const common=name=>({name,present:true,anon_access:false,authenticated_access:false,writer_access:true})
const metadata=()=>({tables:['runs','findings','schedule'].map(name=>({...common(name),rls:true})),functions:['store','claim','finish','metadata'].map(name=>({...common(name),security_definer:false}))})
const collector=(overrides={})=>createSecurityReportDailyCollector({getSecuritySupervisorSnapshot:snapshot,readMetadata:async()=>metadata(),clock:()=>now,...overrides})
test('healthy checks pass only the explicit scope',async()=>{const r=await collector()();assert.equal(r.status,'passed');assert.equal(r.issues.length,0);assert.match(r.summary,/not covered/)})
test('missing or malformed metadata is partial',()=>{for(const bad of [null,{}, {tables:[],functions:[]}])assert.equal(inspectSecurityReportMetadata(bad).status,'partial')})
test('duplicate metadata names fail closed',()=>{const m=metadata();m.tables[1].name='runs';assert.equal(inspectSecurityReportMetadata(m).status,'partial')})
test('RLS and non-service role exposure critical; no raw values',()=>{const m=metadata();m.tables[0].rls=false;m.tables[1].anon_access=true;m.functions[0].authenticated_access=true;m.functions[1].security_definer=true;m.tables[0].secret='secret-value';const r=inspectSecurityReportMetadata(m);assert.equal(r.status,'critical');assert.equal(r.issues.length,4);assert.ok(!JSON.stringify(r).includes('secret-value'))})
test('missing object or writer privilege warning',()=>{const m=metadata();m.tables[0].present=false;m.functions[1].writer_access=false;const r=inspectSecurityReportMetadata(m);assert.equal(r.status,'warning');assert.equal(r.issues.length,2)})
test('unavailable supervisor is partial',async()=>assert.equal((await collector({getSecuritySupervisorSnapshot:()=>null})()).status,'partial'))
test('failed metadata is partial without leaking errors',async()=>{const r=await collector({readMetadata:async()=>{throw Error('secret-value')}})();assert.equal(r.status,'partial');assert.ok(!JSON.stringify(r).includes('secret-value'))})
test('critical findings survive other unavailable checks',async()=>{const s=snapshot();s.last_check.anomaly=true;s.last_check.missing=['ips'];const r=await collector({getSecuritySupervisorSnapshot:()=>s,readMetadata:async()=>null})();assert.equal(r.status,'critical');assert.equal(r.issues.length,1)})
test('warning with missing coverage stays partial',async()=>{const m=metadata();m.tables[0].writer_access=false;const r=await collector({getSecuritySupervisorSnapshot:()=>null,readMetadata:async()=>m})();assert.equal(r.status,'partial');assert.equal(r.issues.length,1)})
test('cancellation prevents work and is propagated',async()=>{const ac=new AbortController();ac.abort();let called=false;await assert.rejects(collector({readMetadata:async()=>{called=true}})({signal:ac.signal}));assert.equal(called,false)})
test('reader uses fixed RPC and abort signal',async()=>{let calls=0;const read=createSecurityReportMetadataReader({rpc:(name)=>{calls++;assert.equal(name,'shadow_security_report_metadata_v1');return {abortSignal:async signal=>{assert.ok(signal instanceof AbortSignal);return {data:metadata(),error:null}}}}});assert.equal(calls,0);assert.deepEqual(await read(),metadata());assert.equal(calls,1)})
test('reader rejects RPC failure and missing cancellation',async()=>{await assert.rejects(createSecurityReportMetadataReader({rpc:()=>({abortSignal:async()=>({error:{message:'secret'}})})})(),/metadata unavailable/);await assert.rejects(createSecurityReportMetadataReader({rpc:()=>Promise.resolve({data:metadata()})})(),/cancellation unavailable/)})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createSecurityReportExportData} from '../src/services/securityReports/securityReportExportData.js'
import {parseExportScope} from '../src/services/securityReports/securityReportExportPolicy.js'
import {RUNS_TABLE,FINDINGS_TABLE} from '../src/services/securityReports/reportStorageContract.js'
const at='2026-12-08T00:00:00.000Z',id='a'.repeat(64),fid='b'.repeat(64)
const run={id,type:'daily_scan',source:'security_supervisor',status:'warning',started_at:at,finished_at:at,findings_count:1,expires_at:'2027-06-06T00:00:00.000Z',retention_held:true,summary:'PRIVATE'}
const finding={id:fid,report_id:id,severity:'warning',source:'database_security',resolution:'pending',first_seen_at:at,last_seen_at:at,occurrences:1,description:'PRIVATE'}
function mock(rows,trace=[]){return {from(table){const q={};trace.push(['from',table]);for(const method of ['select','eq','gte','lte','order','range','in'])q[method]=(...args)=>{trace.push([method,...args]);return q};q.abortSignal=async signal=>{assert.ok(signal instanceof AbortSignal);return {data:rows[table]??[],error:null}};return q}}}
const collect=(db)=>createSecurityReportExportData({db,clock:()=>Date.parse(at)})
test('scope accepts one report or bounded filters only',()=>{assert.deepEqual(parseExportScope({format:'zip',reportId:id}),{format:'zip',reportId:id});for(const bad of [{format:'csv'},{format:'zip',days:1000},{format:'zip',reportId:id,days:7},{format:'zip',extra:true}])assert.throws(()=>parseExportScope(bad),TypeError)})
test('structured export excludes free text and uses bounded queries',async()=>{const trace=[];const data=await collect(mock({[RUNS_TABLE]:[run],[FINDINGS_TABLE]:[finding]},trace))({format:'xlsx',reportId:id});assert.equal(data.reports.length,1);assert.equal(data.findings.length,1);assert.ok(!JSON.stringify(data).includes('PRIVATE'));assert.ok(trace.filter(x=>x[0]==='select').every(x=>!/[\*]|summary|description/.test(x[1])));assert.ok(trace.filter(x=>x[0]==='range').every(x=>x[2]-x[1]+1===200));assert.ok(trace.some(x=>x[0]==='eq'&&x[1]==='id'&&x[2]===id))})
test('finding mismatch is reported rather than silently exporting incomplete data',async()=>{await assert.rejects(collect(mock({[RUNS_TABLE]:[run]}))({format:'zip',reportId:id}),{code:'SECURITY_EXPORT_DATA_CHANGED'})})
test('missing single report is not an empty successful export',async()=>{await assert.rejects(collect(mock({}))({format:'zip',reportId:id}),{code:'SECURITY_EXPORT_REPORT_NOT_FOUND'})})
test('queued filter skips stored terminal runs and does not query database',async()=>{const trace=[];const result=await collect(mock({},trace))({format:'xlsx',status:'queued',days:7});assert.equal(result.reports.length,0);assert.equal(trace.length,0)})
test('cancellation prevents database access',async()=>{const trace=[],abort=new AbortController();abort.abort();await assert.rejects(collect(mock({},trace))({format:'zip',days:7},{signal:abort.signal}));assert.equal(trace.length,0)})

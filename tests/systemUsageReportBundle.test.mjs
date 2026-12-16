import test from 'node:test'
import assert from 'node:assert/strict'
import { createSystemUsageReportBundleBuilder } from '../src/services/systemUsageReportBundle.service.js'
const from = '2026-12-01T00:00:00.000Z', to = '2026-12-02T00:00:00.000Z'
const fields = ['summaryMd', 'problemsMd', 'csv', 'breakdownCsv', 'json']
const history = { totals: { requests: 123 }, error_diagnostics: [{ code: 'E1' }] }
const defer = () => { let resolve, reject; const promise = new Promise((a,b) => {resolve=a;reject=b}); return {promise,resolve,reject} }
function fixture(overrides={}) {
  const calls=[]
  const options = {
    normalizeRange: (from,to) => { if (from >= to) throw Error('invalid range'); return {from,to,requested_to:to} },
    loadHistory: async args => {calls.push(['history',args]); return history},
    loadIncidents: async (from,to) => {calls.push(['incidents',from,to]);return [{id:1,status:'OPEN'}]},
    buildStats: (range,h,i) => {calls.push(['stats']);return {requests:h.totals.requests,incident:i[0].status}},
    renderers:Object.fromEntries(fields.map(key => [key, context=>{calls.push([key]);return {key,context}}])),
    ...overrides,
  }
  const run=createSystemUsageReportBundleBuilder(options)
  return {run,calls,runKind:kind=>run(from,to,kind)}
}
test('full ZIP preserves every existing bundle entry and evidence',async()=>{
  const f=fixture(), b=await f.runKind('full-zip');assert.deepEqual(Object.keys(b),['range',...fields]);
  assert.deepEqual(b.json.context.history.error_diagnostics,[{code:'E1'}]);assert.equal(b.json.context.stats.incident,'OPEN');
  assert.deepEqual(f.calls.map(x=>x[0]),['history','incidents','stats',...fields])
})
for(const [kind,field] of [['summary-md','summaryMd'],['summary-pdf','summaryMd'],['problems-md','problemsMd'],['problems-pdf','problemsMd'],['evidence-json','json']]) {
  test(`${kind} renders only the requested artifact`,async()=>{const f=fixture();const b=await f.runKind(kind);assert.deepEqual(Object.keys(b),['range',field]);assert.deepEqual(f.calls.map(x=>x[0]),['history','incidents','stats',field])})
}
test('usage CSV does not load incidents or build diagnostics',async()=>{const f=fixture();const b=await f.runKind('usage-csv');assert.deepEqual(Object.keys(b),['range','csv']);assert.deepEqual(f.calls.map(x=>x[0]),['history','csv'])})
test('identical concurrent diagnostic ranges share one history, incident and stats computation',async()=>{const d=defer();let n=0;const f=fixture({loadIncidents:async()=>{n++;return d.promise}});const a=f.runKind('summary-md'),b=f.runKind('evidence-json');d.resolve([{status:'OPEN'}]);await Promise.all([a,b]);assert.equal(n,1);assert.equal(f.calls.filter(x=>x[0]==='history').length,1);assert.equal(f.calls.filter(x=>x[0]==='stats').length,1)})
test('completed requests do not reuse stale incident state',async()=>{let n=0;const f=fixture({loadIncidents:async()=>[{status:++n===1?'OPEN':'RESOLVED'}]});assert.equal((await f.runKind('summary-md')).summaryMd.context.stats.incident,'OPEN');assert.equal((await f.runKind('summary-md')).summaryMd.context.stats.incident,'RESOLVED');assert.equal(n,2)})
test('different ranges do not share incidents',async()=>{const f=fixture();await Promise.all([f.run(from,to,'summary-md'),f.run(from,'2026-12-03T00:00:00.000Z','summary-md')]);assert.equal(f.calls.filter(x=>x[0]==='incidents').length,2)})
test('different requested end is not reused even with same effective end',async()=>{const f=fixture({normalizeRange:(from,requested_to)=>({from,to,requested_to})});await Promise.all([f.run(from,to,'summary-md'),f.run(from,'2026-12-03T00:00:00.000Z','summary-md')]);assert.equal(f.calls.filter(x=>x[0]==='incidents').length,2)})
test('errors propagate to concurrent callers and next call can retry',async()=>{let n=0;const f=fixture({loadIncidents:async()=>{if(++n===1)throw Error('DB offline');return [{status:'OPEN'}]}});await Promise.all([assert.rejects(f.runKind('summary-md'),/offline/),assert.rejects(f.runKind('evidence-json'),/offline/)]);await f.runKind('summary-md');assert.equal(n,2)})
test('pending-key cap retains tracked coalescing and preserves overflow behavior',async()=>{const d=defer();let n=0;const f=fixture({maxPending:1,loadIncidents:async()=>{n++;return d.promise}});const a=f.runKind('summary-md'),b=f.runKind('evidence-json'),c=f.run(from,'2026-12-03T00:00:00.000Z','summary-md');d.resolve([{status:'OPEN'}]);await Promise.all([a,b,c]);assert.equal(n,2)})
test('invalid types and ranges do not read database',async()=>{const f=fixture();await assert.rejects(f.runKind('toString'),/Unsupported/);await assert.rejects(f.run(to,from,'full-zip'),/invalid range/);assert.deepEqual(f.calls,[])})
test('renderer failure is not cached or silently ignored',async()=>{let n=0;const renderers=Object.fromEntries(fields.map(key=>[key,()=>{if(++n===1)throw Error('render');return key}]));const f=fixture({renderers});await assert.rejects(f.runKind('summary-md'),/render/);assert.equal((await f.runKind('summary-md')).summaryMd,'summaryMd')})

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSystemUsageCompactCsvBundle, renderSystemUsageCompactCsv } from '../src/services/systemUsageCompactCsv.service.js'
const from='2026-12-01T00:00:00.000Z', to='2026-12-02T00:00:00.000Z'
const row={started_at:from,ended_at:to,source:'verified_summary',count:0,bytes:0,mb:0,errors:0,observed_minutes:0,expected_minutes:1440,partial:true}
const history={view:'summary',range:{requested_from:from,effective_to:to},series:[row]}
const normalizeRange=(from,to)=>({from,to,requested_to:to})
const input={from,to,normalizeRange,loadSummary:async()=>history}
test('preserves existing columns and appends coverage',()=>{
  assert.equal(renderSystemUsageCompactCsv(history).split('\n')[0],'"started_at","ended_at","source","requests","bytes","mb","errors","observed_minutes","expected_minutes","partial"')
})
test('observed zero is distinct from unknown',()=>{
  const values=renderSystemUsageCompactCsv({...history,series:[row,{...row,count:null,bytes:null,mb:null,errors:null}]}).split('\n').slice(1).map(x=>x.split(','))
  assert.deepEqual(values[0].slice(3,7),['"0"','"0"','"0"','"0"']);assert.deepEqual(values[1].slice(3,7),['""','""','""','""'])
})
test('escapes CSV text and retains partial flag',()=>{assert.match(renderSystemUsageCompactCsv({...history,series:[{...row,source:'a"b'}]}),/"a""b"/);assert.match(renderSystemUsageCompactCsv(history),/"1440","true"$/)})
test('summary-only bundle loads exact effective range once',async()=>{let calls=[];const b=await buildSystemUsageCompactCsvBundle({...input,loadSummary:async args=>{calls.push(args);return history}});assert.deepEqual(calls,[{from,to}]);assert.deepEqual(Object.keys(b),['range','csv']);assert.equal(b.range.to,to)})
test('invalid range validation stops database access',async()=>{await assert.rejects(buildSystemUsageCompactCsvBundle({...input,normalizeRange:()=>{throw Error('invalid range')},loadSummary:()=>assert.fail('unexpected load')}),/invalid range/)})
test('wrong range, detailed response or failed read cannot be exported',async()=>{await assert.rejects(buildSystemUsageCompactCsvBundle({...input,loadSummary:async()=>({...history,range:{requested_from:from,effective_to:from}})}),/range mismatch/);await assert.rejects(buildSystemUsageCompactCsvBundle({...input,loadSummary:async()=>({...history,view:'detail'})}),/requires verified summary/);await assert.rejects(buildSystemUsageCompactCsvBundle({...input,loadSummary:async()=>{throw Error('offline')}}),/offline/)})

import test from 'node:test'
import assert from 'node:assert/strict'
import { getSystemUsageIncidentCounts } from '../src/services/systemUsageIncidentCounts.service.js'
import { buildIncidentCountPatch } from '../scripts/applyIncidentCountsRouting.mjs'

const rpc = (payload, error = null) => ({rpc: async (name,args) => {
  assert.equal(name, 'system_usage_incident_counts_v1')
  assert.equal(args.p_mode === 'overview' || args.p_mode === 'problem_center', true)
  return {data:payload,error}
}})
const over = {total:9,critical:0,high:4,medium:2,resolved_today:1}
const center = {new:10,active:100,monitoring:1,resolved:15,recovered:8,resolved_new:3}

test('one RPC returns exact overview fields and preserves range arguments',async()=>{
  let calls = 0
  const result = await getSystemUsageIncidentCounts({db:{rpc: async (name,args)=>{
    calls++;assert.equal(args.p_from,'2026-12-28T00:00:00.000Z');return {data:over,error:null}
  }},mode:'overview',from:'2026-12-28T00:00:00.000Z',to:'2026-12-29T00:00:00.000Z'})
  assert.equal(calls,1);assert.deepEqual(result,over)
})
test('problem center summary returns six unchanged count fields',async()=>{
  assert.deepEqual(await getSystemUsageIncidentCounts({db:rpc(center),mode:'problem_center'}),center)
})
test('missing RPC explicitly falls back without hiding database failures',async()=>{
  for(const code of ['PGRST202','42883']){
    assert.equal(await getSystemUsageIncidentCounts({db:rpc(null,{code}),mode:'overview'}),null)
  }
  await assert.rejects(getSystemUsageIncidentCounts({db:rpc(null,{code:'42501'}),mode:'overview'}))
})
test('invalid payload fails closed rather than showing zero active incidents',async()=>{
  for(const payload of [null,{}, {...over,total:2}, {...over,high:'4'}, {...over,total:-1}]) {
    await assert.rejects(getSystemUsageIncidentCounts({db:rpc(payload),mode:'overview'}))
  }
})
test('invalid modes cannot query the database',async()=>{
  let calls=0
  await assert.rejects(getSystemUsageIncidentCounts({db:{rpc:()=>{calls++}},mode:'bad'}),/Unsupported/)
  assert.equal(calls,0)
})
test('routing patch is precise, idempotent, and preserves existing fallbacks',()=>{
  const src=`import express from 'express'\nrouter.get('/incident-overview', foo)\n    const [total, critical, high, medium, resolved] = await Promise.all([\n      count(active()),\n    ])\nrouter.get('/problem-center', bar)\n      const [newCount, active, monitoring, resolved, recovered, resolvedNew] = await Promise.all([\n        count(foo()),\n      ])\n`
  const once=buildIncidentCountPatch(src)
  assert.ok(once.includes('getSystemUsageIncidentCounts'))
  assert.ok(once.includes('count(active())'))
  assert.ok(once.includes('count(foo())'))
  assert.equal(once,buildIncidentCountPatch(once))
  assert.throws(()=>buildIncidentCountPatch('import a from "a"'),/Unexpected/)
})

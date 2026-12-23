import test from 'node:test'
import assert from 'node:assert/strict'
import { parseDistributionAnalysisQuery } from '../src/services/storyDistributionAnalysisQuery.service.js'
import { createDistributionAnalysisPageReader } from '../src/services/storyDistributionAnalysisPage.service.js'

const now = Date.UTC(2026, 11, 23, 7)
const day = '2026-12-22'
const validResult = { ok: true, scanned: 12, completeSamples: 0, evaluated: 0,
  proposed: 0, saved: 0, mode: 'report_only', nextCursor: null,
  reason: 'INSUFFICIENT_VERIFIED_DATA' }

test('defaults to previous Cambodia day', () => {
  assert.deepEqual(parseDistributionAnalysisQuery({}, now), {day, after: null})
})
test('invalid calendar date rejected', () => {
  assert.throws(() => parseDistributionAnalysisQuery({day:'2026-02-30'}, now))
})
test('current and older-than-retention dates rejected', () => {
  assert.throws(() => parseDistributionAnalysisQuery({day:'2026-12-23'}, now))
  assert.throws(() => parseDistributionAnalysisQuery({day:'2026-10-01'}, now))
})
test('invalid cursor rejected', () => {
  assert.throws(() => parseDistributionAnalysisQuery({day,after:'123'}, now))
})
test('cached read avoids extra database load', async () => {
  let calls=0
  const read=createDistributionAnalysisPageReader(async()=>{calls++;return validResult})
  assert.equal((await read({day})).limit, 100)
  await read({day})
  assert.equal(calls, 1)
})
test('single flight joins same report request', async () => {
  let calls=0
  const read=createDistributionAnalysisPageReader(async()=>{calls++;await new Promise(r=>setTimeout(r,10));return validResult})
  await Promise.all([read({day}),read({day})])
  assert.equal(calls, 1)
})
test('two parallel pages max, third gets busy', async () => {
  const resolvers=[]
  const read=createDistributionAnalysisPageReader(()=>new Promise(resolve=>{resolvers.push(resolve)}))
  const first=read({day,after:'a'})
  const second=read({day,after:'b'})
  await assert.rejects(read({day,after:'c'}), /ANALYSIS_BUSY/)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(resolvers.length, 2)
  for (const resolve of resolvers) resolve(validResult)
  await Promise.all([first, second])
})
test('invalid write-like report is rejected and not cached', async () => {
  let calls=0
  const read=createDistributionAnalysisPageReader(async()=>{calls++;return {...validResult,saved:1}})
  await assert.rejects(read({day}),/INVALID_ANALYSIS_REPORT/)
  await assert.rejects(read({day}),/INVALID_ANALYSIS_REPORT/)
  assert.equal(calls,2)
})
test('cache expires after fifteen minutes', async () => {
  let clock=0,calls=0
  const read=createDistributionAnalysisPageReader(async()=>{calls++;return validResult},{now:()=>clock})
  await read({day})
  clock=900001
  await read({day})
  assert.equal(calls,2)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { finalScheduler } from '../scripts/protectionHistoryFinalPatch.mjs'
import { patchScheduler } from '../scripts/integrateProtectionHistory.mjs'
const fixture='async function persistSystemUsageSnapshot() {\n    const windowEnd = alignedWindowEnd(now)\n\n    const initial = 1\n}'
test('preserves exported scheduler',()=>{const s=finalScheduler('export '+fixture);assert.match(s,/export async function persistSystemUsageSnapshot/);assert.doesNotMatch(s,/export const tickProtectionHistory/);assert.equal(finalScheduler(s),s)})
test('repairs previously applied batch 04',()=>{const s=finalScheduler(patchScheduler(fixture).replace('const tickProtectionHistory =','export const tickProtectionHistory ='));assert.match(s,/export async function persistSystemUsageSnapshot/);assert.equal(finalScheduler(s),s)})
test('private scheduler remains private',()=>{const s=finalScheduler(fixture);assert.doesNotMatch(s,/export async function/);assert.equal(finalScheduler(s),s)})
test('missing anchors fail closed',()=>assert.throws(()=>finalScheduler('unrelated')))

test('rejects duplicate declaration',()=>{const s=finalScheduler(fixture);assert.throws(()=>finalScheduler(s.replace('async function persistSystemUsageSnapshot()', 'const tickProtectionHistory = createProtectionHistoryTick(protectionHistory)\nasync function persistSystemUsageSnapshot()')), /Duplicate/)})
test('batch 04 patch preserves export and is repeatable',()=>{const s=patchScheduler('export '+fixture);assert.match(s,/export async function persistSystemUsageSnapshot/);assert.equal(patchScheduler(s),s)})

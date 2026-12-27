import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ACTIVATION_TARGETS, prepareActivation, verifyIntegrationOutput } from '../scripts/activateProtectionHistory.mjs'
import { targets } from '../scripts/protectionHistoryFinalPatch.mjs'

// Works on either an unactivated main or the ephemeral activated checkout.
test('activation targets exactly the three old integration files', () => {
  assert.deepEqual(targets.map(([path]) => path), [...ACTIVATION_TARGETS])
})

test('all three source rewrites are repeatable, guarded and syntactically valid', () => {
  const changes = prepareActivation()
  assert.equal(changes.length,3)
  for (const item of changes) {
    assert.equal(targets.find(([p])=>p===item.path)[1](item.updated), item.updated)
    assert.ok(item.updated.length >= item.original.length - 30)
    verifyIntegrationOutput(item.path,item.original,item.updated)
  }
})

test('closed-window validation rejects a destructive historical snapshot', () => {
  const before = readFileSync(new URL('../src/services/protectionReport.service.js',import.meta.url),'utf8')
  const activated = targets[0][1](before)
  const broken = activated.replace('  function snapshot(', '  function snapshot(').replace('    const from = Math.floor(now / MINUTE)', '    prune(now)\n    const from = Math.floor(now / MINUTE)')
  assert.throws(()=>verifyIntegrationOutput(ACTIVATION_TARGETS[0],before,broken), /historical snapshot would discard future data/)
})

test('the route guard cannot be removed accidentally', () => {
  const before = readFileSync(new URL('../src/routes/adminSearchInsights.routes.js',import.meta.url),'utf8')
  const activated=targets[2][1](before)
  const broken=activated.replace("requireAdminPermission('system_control.view'), adminSearchReadLimit, getAdminProtectionHistory", 'getAdminProtectionHistory')
  assert.throws(()=>verifyIntegrationOutput(ACTIVATION_TARGETS[2],before,broken), /permission or existing limiter/)
})

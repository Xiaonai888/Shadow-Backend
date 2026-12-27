/**
 * Creates the three concrete integration replacements in the checked-out
 * repository. No GitHub write, production SQL, deploy, network, or feature flag.
 *
 * --check (default): validate every replacement, do not write.
 * --apply: atomically update the three local checkout files (with rollback).
 *
 * This is intended for an ephemeral GitHub Actions checkout; download the
 * resulting ZIP and commit its 3 replacements yourself after review.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { targets } from './protectionHistoryFinalPatch.mjs'
import { preflight } from './protectionHistoryPreflight.mjs'

export const ACTIVATION_TARGETS = Object.freeze([
  'src/services/protectionReport.service.js',
  'src/services/systemUsagePersistence.service.js',
  'src/routes/adminSearchInsights.routes.js',
])
const root = fileURLToPath(new URL('../', import.meta.url))

function requireExactly(condition, message) {
  if (!condition) throw new Error('PROTECTION_ACTIVATION_INVALID: ' + message)
}

export function verifyIntegrationOutput(path, oldCode, nextCode) {
  requireExactly(typeof oldCode === 'string' && typeof nextCode === 'string', 'invalid source')
  if (path === ACTIVATION_TARGETS[0]) {
    requireExactly(nextCode.includes('export function getClosedProtectionReport({from,to})'), 'closed-window reader missing')
    requireExactly(nextCode.includes('now:end-1'), 'closed-window boundary inaccurate')
    const snapshotStart = nextCode.indexOf('  function snapshot(')
    const snapshotEnd = nextCode.indexOf('  function report(', snapshotStart)
    requireExactly(snapshotStart > 0 && snapshotEnd > snapshotStart, 'snapshot boundaries missing')
    const snapshotSource = nextCode.slice(snapshotStart, snapshotEnd)
    requireExactly(!snapshotSource.includes('prune(now)'), 'historical snapshot would discard future data')
    requireExactly(nextCode.includes('    prune(now)'), 'observation retention pruning removed')
  } else if (path === ACTIVATION_TARGETS[1]) {
    requireExactly((nextCode.match(/const tickProtectionHistory = createProtectionHistoryTick\(protectionHistory\)/g) || []).length === 1, 'scheduler declaration duplicated')
    requireExactly((nextCode.match(/void tickProtectionHistory\(now\)/g) || []).length === 1, 'scheduler hook missing or duplicated')
    requireExactly(nextCode.includes('import { protectionHistory }'), 'history runtime import missing')
    requireExactly(nextCode.includes('import { createProtectionHistoryTick }'), 'existing scheduler tick import missing')
    requireExactly((nextCode.match(/(?:export )?async function persistSystemUsageSnapshot\(\) \{/g) || []).length === 1, 'existing persistence function changed')
    requireExactly(nextCode.includes('function startSystemUsagePersistence()'), 'existing scheduler entry point missing')
  } else if (path === ACTIVATION_TARGETS[2]) {
    requireExactly((nextCode.match(/router\.get\('\/protection-report\/history'/g) || []).length === 1, 'history route duplicated or missing')
    requireExactly(nextCode.includes("router.get('/protection-report/history', requireAdminPermission('system_control.view'), adminSearchReadLimit, getAdminProtectionHistory)"), 'history route permission or existing limiter missing')
    requireExactly(nextCode.indexOf("router.get('/protection-report/history'") < nextCode.indexOf("router.get('/protection-report',"), 'history route must be before live report route')
  } else {
    throw new Error('Unexpected activation path: ' + path)
  }
}

export function prepareActivation(base = root) {
  preflight(new URL('file://' + resolve(base) + '/'))
  requireExactly(targets.length === ACTIVATION_TARGETS.length && targets.every(([p], i) => p === ACTIVATION_TARGETS[i]), 'unexpected target list')
  const planned = targets.map(([path, transform]) => {
    const full = resolve(base, path)
    const original = readFileSync(full, 'utf8')
    const updated = transform(original)
    requireExactly(transform(updated) === updated, 'patch not idempotent: ' + path)
    verifyIntegrationOutput(path, original, updated)
    return {path, full, original, updated, changed: original !== updated}
  })
  const folder = mkdtempSync(join(tmpdir(), 'shadow-protection-activation-'))
  try {
    for (const [i, p] of planned.entries()) {
      const syntax = join(folder, `${i}.mjs`)
      writeFileSync(syntax, p.updated)
      const checked = spawnSync(process.execPath, ['--check', syntax], {encoding: 'utf8', timeout: 10000})
      requireExactly(checked.status === 0, 'syntax check failed: ' + p.path + ': ' + (checked.stderr || '').slice(0, 600))
    }
  } finally { rmSync(folder, {recursive: true, force: true}) }
  return planned
}

export function applyActivation(plan) {
  requireExactly(Array.isArray(plan) && plan.length === 3, 'incomplete plan')
  const written = []
  try {
    for (const p of plan) {
      requireExactly(readFileSync(p.full, 'utf8') === p.original, 'source changed during activation: ' + p.path)
      if (p.changed) {writeFileSync(p.full, p.updated); written.push(p)}
    }
    for (const p of plan) requireExactly(readFileSync(p.full, 'utf8') === p.updated, 'write verification failed: ' + p.path)
  } catch (e) {
    for (const p of written.reverse()) writeFileSync(p.full, p.original)
    throw e
  }
  return written.length
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flags = process.argv.slice(2)
  try {
    requireExactly(flags.length === 0 || (flags.length === 1 && ['--check', '--apply'].includes(flags[0])), 'use --check or --apply')
    const apply = flags.includes('--apply')
    const planned = prepareActivation()
    if (apply) applyActivation(planned)
    for (const p of planned) console.log(`${apply ? 'APPLIED' : 'CHECK'} ${p.changed ? 'CHANGE' : 'ALREADY'} ${p.path}`)
    console.log(`Protection activation ${apply ? 'local replacements generated' : 'validated'}; feature disabled by default; no SQL, network, or deploy.`)
  } catch (error) {
    console.error(String(error?.message || error))
    process.exitCode = 1
  }
}

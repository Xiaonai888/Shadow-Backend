#!/usr/bin/env node
// Safe, repeatable update of the two EXISTING bounded Admin count branches.
// Usage: node scripts/applyIncidentCountsRouting.mjs --check | --apply
import { readFileSync, writeFileSync } from 'node:fs'

const PATH = 'src/routes/adminSystemControl.routes.js'
const IMPORT_LINE = "import { getSystemUsageIncidentCounts } from '../services/systemUsageIncidentCounts.service.js'"
const OVERVIEW_MARKER = 'const [total, critical, high, medium, resolved] = await Promise.all(['
const CENTER_MARKER = 'const [newCount, active, monitoring, resolved, recovered, resolvedNew] = await Promise.all(['
const OVERVIEW_REPLACEMENT = `const incidentRollup = await getSystemUsageIncidentCounts({\n      db: supabase, mode: 'overview', from, to,\n      dayStart: new Date(start).toISOString(), now: new Date(now).toISOString(),\n    })\n    const [total, critical, high, medium, resolved] = incidentRollup\n      ? [incidentRollup.total, incidentRollup.critical, incidentRollup.high,\n         incidentRollup.medium, incidentRollup.resolved_today]\n      : await Promise.all([`
const CENTER_REPLACEMENT = `const incidentRollup = await getSystemUsageIncidentCounts({\n        db: supabase, mode: 'problem_center', from, to,\n        now: new Date(now).toISOString(),\n      })\n      const [newCount, active, monitoring, resolved, recovered, resolvedNew] = incidentRollup\n        ? [incidentRollup.new, incidentRollup.active, incidentRollup.monitoring,\n           incidentRollup.resolved, incidentRollup.recovered, incidentRollup.resolved_new]\n        : await Promise.all([`

function once(source, marker) {
  return source.split(marker).length === 2
}

export function buildIncidentCountPatch(source) {
  if (typeof source !== 'string' || !source.includes("router.get('/incident-overview'") ||
      !source.includes("router.get('/problem-center'")) {
    throw new Error('Unexpected Admin System Control route layout')
  }
  const overviewNew = source.includes(OVERVIEW_REPLACEMENT)
  const centerNew = source.includes(CENTER_REPLACEMENT)
  if (!overviewNew && !once(source, OVERVIEW_MARKER)) throw new Error('Overview anchor missing or duplicated')
  if (!centerNew && !once(source, CENTER_MARKER)) throw new Error('Problem Center anchor missing or duplicated')
  let updated = source
  if (!overviewNew) updated = updated.replace(OVERVIEW_MARKER, OVERVIEW_REPLACEMENT)
  if (!centerNew) updated = updated.replace(CENTER_MARKER, CENTER_REPLACEMENT)
  if (!updated.includes(IMPORT_LINE)) {
    // Insert BEFORE the first original import, so no original imports are replaced.
    const match = updated.match(/^import\s/m)
    if (!match) throw new Error('Expected an ES module with imports')
    updated = updated.replace(/^import\s/m, `${IMPORT_LINE}\nimport `)
  }
  if (!updated.includes(OVERVIEW_REPLACEMENT) || !updated.includes(CENTER_REPLACEMENT)) {
    throw new Error('Incident count patch did not apply')
  }
  return updated
}

if (process.argv[1]?.endsWith('applyIncidentCountsRouting.mjs')) {
  const mode = process.argv[2]
  if (!['--check', '--apply'].includes(mode)) {
    console.error('Usage: node scripts/applyIncidentCountsRouting.mjs --check | --apply')
    process.exitCode = 2
  } else {
    const original = readFileSync(PATH, 'utf8')
    const result = buildIncidentCountPatch(original)
    if (mode === '--apply' && result !== original) writeFileSync(PATH, result)
    console.log(JSON.stringify({ ok: true, mode, patch_needed: result !== original, path: PATH }))
  }
}

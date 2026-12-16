import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { checks } from './checks.mjs'

const [mode, rootArg = '.', flag] = process.argv.slice(2)
if (!Object.hasOwn(checks, mode || '') || (flag && flag !== '--source-only')) {
  console.error('Usage: node verify.mjs backend|web|admin [repo-root] [--source-only]')
  process.exit(2)
}
const root = resolve(rootArg), config = checks[mode]
let failures = 0, passed = 0, warnings = 0
const read = path => readFileSync(resolve(root, path), 'utf8')
for (const [label, path, patterns] of config.sources) {
  let ok = false
  try { const source = read(path); ok = patterns.every(pattern => pattern.test(source)) } catch {}
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} — ${path}`)
  if (ok) passed++; else failures++
}
if (config.legacy) {
  try {
    if (config.legacy[1].test(read(config.legacy[0]))) {
      warnings++
      console.log('WARN PDF delivery=direct is shared with the old r2_worker protocol. A cached older client may reject r2_presigned. Verify or resolve before release.')
    }
  } catch {}
}
if (flag !== '--source-only') {
  for (const file of config.tests) {
    if (!existsSync(resolve(root, file))) { failures++; console.log(`FAIL missing test: ${file}`); continue }
    // Force dummy credentials for local mocked tests; never use production credentials.
    const env = { ...process.env, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'local-test-only' }
    const result = spawnSync(process.execPath, ['--test', file], { cwd: root, env, stdio: 'inherit', timeout: 60000 })
    if (result.status === 0) passed++
    else { failures++; console.log(`FAIL ${file}${result.error ? ': '+result.error.message : ''}`) }
  }
} else console.log('SKIPPED local tests (--source-only).')
console.log(JSON.stringify({ repository: mode, passed_checks_or_test_files: passed, failed: failures, warnings, production_verified: false }, null, 2))
// Warnings require manual review; source-only checks cannot authorize deployment.
process.exitCode = failures ? 1 : warnings ? 2 : 0

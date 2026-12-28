import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const TARGET = 'src/middleware/spamGuard.middleware.js'
const ORIGINAL_IMPORT = "import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'"
const DUAL_IMPORT = "import { evaluateSpamGuardDual } from '../services/spamGuardDualRpc.service.js'"
const FIRST_LINE = '      guardRpcCalls += 1\n      let result = await evaluateGuard({'
const LAST_LINE = '\n      markHealthy()'

export function applySpamGuardDualRpcPatch(source) {
  if (typeof source !== 'string' || !source.includes(ORIGINAL_IMPORT)) {
    throw new Error('SPAM_GUARD_SOURCE_UNEXPECTED')
  }
  const alreadyImported = source.includes(DUAL_IMPORT)
  const alreadyIntegrated = source.includes('SHADOW_SPAM_GUARD_DUAL_RPC_ENABLED')
  if (alreadyImported || alreadyIntegrated) {
    if (alreadyImported && alreadyIntegrated) return { code: source, changed: false }
    throw new Error('SPAM_GUARD_PARTIAL_PATCH_DETECTED')
  }
  const start = source.indexOf(FIRST_LINE)
  const end = source.indexOf(LAST_LINE, start)
  if (start < 0 || end < start || source.indexOf(FIRST_LINE, start + 1) !== -1) {
    throw new Error('SPAM_GUARD_EVALUATION_ANCHOR_CHANGED')
  }
  const original = source.slice(start, end)
  if (!original.includes('safeIpFallbackMultiplier') ||
      !original.includes('effectiveScope = fallbackScope') ||
      !original.includes('const fallbackResult = await evaluateGuard({')) {
    throw new Error('SPAM_GUARD_FALLBACK_CONTRACT_CHANGED')
  }
  const wrappedOld = original.split('\n').map(line => line ? `  ${line}` : line).join('\n')
  const replacement = `      let result\n` +
`      if (process.env.SHADOW_SPAM_GUARD_DUAL_RPC_ENABLED === 'true' &&\n` +
`          canUseIpFallback(safeScope, identity) &&\n` +
`          Number.isSafeInteger(safeThreshold) && safeThreshold <= 1000000 &&\n` +
`          Number.isSafeInteger(safeWindowSeconds) && safeWindowSeconds <= 86400 &&\n` +
`          Number.isSafeInteger(safeIpFallbackMultiplier) && safeIpFallbackMultiplier <= 20) {\n` +
`        guardRpcCalls += 1\n` +
`        const combined = await evaluateSpamGuardDual({\n` +
`          db: supabase, guardKey: identity.guardKey, scope: safeScope, identity,\n` +
`          requestPath, method: req.method, threshold: safeThreshold,\n` +
`          windowSeconds: safeWindowSeconds,\n` +
`          ipFallbackMultiplier: safeIpFallbackMultiplier,\n` +
`        })\n` +
`        result = combined.result\n` +
`        effectiveScope = combined.scope\n` +
`        effectiveGuardKey = combined.guardKey\n` +
`        effectiveIdentityType = combined.identityType\n` +
`      } else {\n` +
wrappedOld.replace('let result = await evaluateGuard({', 'result = await evaluateGuard({') +
`\n      }\n`
  const code = source.replace(ORIGINAL_IMPORT, `${ORIGINAL_IMPORT}\n${DUAL_IMPORT}`)
    .replace(original, replacement)
  if (!code.includes('SHADOW_SPAM_GUARD_DUAL_RPC_ENABLED') || !code.includes(DUAL_IMPORT)) {
    throw new Error('SPAM_GUARD_PATCH_NOT_APPLIED')
  }
  return { code, changed: true }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const args = new Set(process.argv.slice(2))
  if ([...args].some(arg => !['--check', '--write', '--verify'].includes(arg))) {
    throw new Error('Unknown patch argument')
  }
  const file = resolve(process.cwd(), TARGET)
  const current = readFileSync(file, 'utf8')
  const { code, changed } = applySpamGuardDualRpcPatch(current)
  if (args.has('--verify') && changed) throw new Error('SPAM_GUARD_NOT_YET_PATCHED')
  if (args.has('--write') && changed) writeFileSync(file, code)
  console.log(JSON.stringify({ file: TARGET, changed, written: changed && args.has('--write') }))
}

/** Build a reviewable ZIP containing ONLY the three real Replace files. */
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ACTIVATION_TARGETS, prepareActivation } from './activateProtectionHistory.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))

export function packageReplacements({output = 'artifacts/Shadow-Protection-Report-Backend-08-Replace3.zip', projectRoot = root} = {}) {
  // Refuse to package if integration wasn't actually applied in this checkout.
  const changes = prepareActivation(projectRoot)
  if (changes.some(p => p.changed)) throw new Error('PROTECTION_HISTORY_NOT_ACTIVATED: execute activateProtectionHistory.mjs --apply first')
  const file = resolve(projectRoot, output)
  mkdirSync(resolve(file, '..'), {recursive: true})
  const result = spawnSync('zip', ['-q', '-9', file, ...ACTIVATION_TARGETS], {cwd: projectRoot, encoding:'utf8', timeout: 20000})
  if (result.status !== 0) throw new Error('ZIP packaging failed: ' + String(result.stderr || '').slice(0, 300))
  const bytes = readFileSync(file)
  if (bytes.subarray(0, 2).toString() !== 'PK') throw new Error('Invalid activation ZIP')
  const listing = spawnSync('unzip', ['-Z1', file], {cwd: projectRoot, encoding:'utf8', timeout: 20000})
  if (listing.status !== 0 || listing.stdout.trim().split('\n').sort().join('|') !== [...ACTIVATION_TARGETS].sort().join('|')) throw new Error('Incorrect files in activation ZIP')
  return {file, bytes:bytes.length, files:ACTIVATION_TARGETS}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('No parameters supported; use the fixed safe output')
    const result=packageReplacements()
    console.log('Created', result.file, 'bytes=',result.bytes)
    for(const path of result.files)console.log('Replace:',path)
    console.log('Not deployed. Download the artifact and commit the three files manually.')
  } catch(e) {console.error(e.message);process.exitCode=1}
}

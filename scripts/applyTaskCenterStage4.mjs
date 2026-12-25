// Stage 4 targeted patch. Run once from the repository or this script's location:
// node scripts/applyTaskCenterStage4.mjs
// Leaves all preexisting cache, polling, RPC, mission and payment code untouched.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = resolve(root, 'src/controllers/tasks.controller.js')
const ledger = resolve(root, 'feature-sync/api-changes.json')
const source = readFileSync(target, 'utf8')
const declaration = readFileSync(ledger, 'utf8')

const oldImport = "import { getTaskOverviewSnapshot, recordTaskWeeklySession } from '../services/taskCenterReadRpc.service.js'"
const addedImport = "import { assertTaskOverviewCriticalReads } from '../services/taskCenterOverviewIntegrity.service.js'"
const anchor = `    const user =\n      userResult.status === 'fulfilled' ? userResult.value : null`
const guard = `    // Do not send a success-shaped zero balance if a required read failed.
    try {
      assertTaskOverviewCriticalReads({
        user: userResult,
        wallet: walletResult,
        check_in: checkInResult,
        chest: rewardChestResult,
        reading_reward: readingRewardResult,
        daily_vote_claim: claimResult,
      })
    } catch (error) {
      markRequestDiagnostic({
        task_overview_integrity: 'required_read_failed',
        task_overview_failed_stage: String(error?.stage || 'unknown'),
      })
      throw error
    }

`
const changeId = 'TASK_CENTER_OVERVIEW_REQUIRED_READ_INTEGRITY_STAGE4'
const entry = {
  changeId,
  featureId: 'TASK_CENTER_OVERVIEW',
  kind: 'bugfix',
  appImpact: 'review',
  summary: 'Fail closed with existing HTTP 500 error on rejected or invalid critical Task Center overview reads instead of returning a false success with zero wallet/reward state. Preserve all successful API shape, polling, cache, mission selection, RPCs, reward rules and database operations. No new Supabase calls.',
  paths: [
    'src/services/taskCenterOverviewIntegrity.service.js',
    'src/controllers/tasks.controller.js',
    'tests/taskCenterOverviewIntegrity.test.mjs',
    'tests/taskCenterOverviewRouteContract.test.mjs',
    'feature-sync/api-changes.json',
  ],
  tests: '14/14 pure guard tests; 3 source contract tests in isolated fixture, Node 22. No production Supabase/Render or full repository CI; verify on staging before deployment.',
}

function singleReplace(input, oldText, newText) {
  if (!input.includes(oldText) || input.indexOf(oldText) !== input.lastIndexOf(oldText)) {
    throw new Error('Source does not match expected GitHub Task Center version; no patch applied')
  }
  return input.replace(oldText, newText)
}

let next = source
if (!source.includes(addedImport)) {
  next = singleReplace(next, oldImport, oldImport + '\n' + addedImport)
}
if (!source.includes('assertTaskOverviewCriticalReads({')) {
  const start = next.indexOf('export async function getTaskOverview(req, res)')
  const end = next.indexOf('async function claimCheckInReward(', start)
  if (start < 0 || end <= start || !next.slice(start,end).includes(anchor)) {
    throw new Error('Controller structure changed; no patch applied')
  }
  next = singleReplace(next, anchor, guard + anchor)
}

const parsed = JSON.parse(declaration)
if (!Array.isArray(parsed.changes)) throw new TypeError('Invalid feature-sync api-changes ledger')
let nextLedger = declaration
if (!parsed.changes.some(row => row.changeId === changeId)) {
  const closing = /\n  \]\s*\}\s*$/
  if (!closing.test(declaration)) throw new Error('Unexpected api-changes ledger layout')
  const item = JSON.stringify(entry, null, 2).split('\n').map(line => '    ' + line).join('\n')
  const comma = parsed.changes.length ? ',' : ''
  nextLedger = declaration.replace(closing, `${comma}\n${item}\n  ]\n}\n`)
  JSON.parse(nextLedger)
}

if (process.argv.includes('--check')) {
  console.log(next === source && nextLedger === declaration ? 'ALREADY_APPLIED' : 'READY_TO_APPLY')
} else {
  if (next !== source) writeFileSync(target, next)
  if (nextLedger !== declaration) writeFileSync(ledger, nextLedger)
  console.log(next === source && nextLedger === declaration ? 'ALREADY_APPLIED' : 'STAGE4_APPLIED')
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/controllers/tasks.controller.js', import.meta.url), 'utf8')
const start = source.indexOf('export async function getTaskOverview(req, res)')
const end = source.indexOf('async function claimCheckInReward(', start)
const overview = source.slice(start, end)
const readRpc = readFileSync(new URL('../src/services/taskCenterReadRpc.service.js', import.meta.url), 'utf8')
const dailyAssignment = readFileSync(new URL('../src/services/taskCenterDailyStoryAssignment.service.js', import.meta.url), 'utf8')
const rewardSession = readFileSync(new URL('../src/services/readingRewardSessionAtomic.service.js', import.meta.url), 'utf8')
const history = readFileSync(new URL('../src/services/taskCenterSelectionHistory.service.js', import.meta.url), 'utf8')
const queueSource = readFileSync(new URL('../src/services/readingRewardEventQueue.service.js', import.meta.url), 'utf8')
const dailyActivity = readFileSync(new URL('../src/services/readerDailyActivity.service.js', import.meta.url), 'utf8')

test('critical read validation runs after Promise.allSettled and before wallet conversion', () => {
  assert.ok(start >= 0 && end > start)
  const allSettled = overview.indexOf('await Promise.allSettled(')
  const guard = overview.indexOf('assertTaskOverviewCriticalReads({')
  const wallet = overview.indexOf('publicWallet(wallet)')
  assert.ok(allSettled >= 0 && guard > allSettled && wallet > guard)
})

test('existing reward, assignments and smart auto delivery are not redirected', () => {
  assert.match(overview, /getTaskOverviewSnapshot\(/)
  assert.match(overview, /getReaderReadingMissions\(userId, true\)/)
  assert.match(overview, /getTaskCenterDailyStoryAssignment\(\)/)
  assert.match(overview, /recordSmartAutoAfterResponse\(res, userId, readingMissions\)/)
})

test('integrity errors use existing HTTP 500 and diagnostic stage', () => {
  assert.match(overview, /task_overview_failed_stage/)
  assert.match(overview, /throw error/)
  assert.match(overview, /return res\.status\(500\)\.json\(/)
})

test('snapshot still checks owner and reward date', () => {
  assert.match(readRpc, /Invalid Task Center snapshot owner/)
  assert.match(readRpc, /Invalid Task Center snapshot date/)
})

test('weekly milestone claims reject malformed or duplicate evidence', () => {
  assert.match(readRpc, /claims\.has\(milestone\)/)
  assert.match(readRpc, /milestone > count/)
  assert.match(readRpc, /Invalid Weekly Reading claims response/)
})

test('daily story assignment filters published, undeleted and non-adult content', () => {
  assert.match(dailyAssignment, /\.eq\('status', 'published'\)/)
  assert.match(dailyAssignment, /\.is\('deleted_at', null\)/)
  assert.match(dailyAssignment, /Boolean\(story\.is_adult\)/)
  assert.match(dailyAssignment, /Boolean\(story\.is_shadow_exclusive\)/)
})

test('reading reward RPC and legacy fallback preserve user and date', () => {
  assert.match(rewardSession, /record_reader_reading_reward_session/)
  assert.match(rewardSession, /Invalid legacy reading reward date or owner/)
  assert.match(rewardSession, /String\(reward\.reward_date\)/)
  assert.match(rewardSession, /secondsAdded > secondsToAdd/)
  assert.match(rewardSession, /\.eq\('active_seconds', reward\.active_seconds\)/)
  assert.match(rewardSession, /LEGACY_RETRY_LIMIT/)
})

test('selection history keeps bounded 50-entry pages and a single story title query', () => {
  assert.match(history, /const MAX_LIMIT = 50/)
  assert.match(history, /\.in\('id', ids\)/)
  assert.match(history, /\.limit\(MAX_LIMIT\)/)
  assert.doesNotMatch(history, /ids\.slice\(start, start \+ 30\)/)
})

test('daily reader cache is bounded while preserving ignoreDuplicates', () => {
  assert.match(dailyActivity, /MAX_RECORDED_READERS = 20000/)
  assert.match(dailyActivity, /ignoreDuplicates: true/)
  assert.match(dailyActivity, /pendingReaders\.has\(key\)/)
})

test('reading events survive rejected inserts and retry exactly the same batch', async () => {
  const received = []
  let attempts = 0
  const timers = new Map()
  let nextTimer = 0
  const supabase = {
    from(table) {
      assert.equal(table, 'reader_reading_reward_events')
      return {
        async insert(batch) {
          received.push(batch.map(item => ({ ...item })))
          attempts += 1
          if (attempts === 1) throw new Error('simulated network failure')
          return { error: null }
        },
      }
    },
  }
  const sandbox = {
    supabase,
    console: { error() {} },
    Date,
    Number,
    Math,
    setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return { id, unref() {} } },
    clearTimeout(timer) { timers.delete(timer?.id) },
  }
  const prepared = queueSource
    .replace(/^import \{ supabase \} from '\.\.\/config\/supabase\.js'\r?\n/m, '')
    .replaceAll('export function ', 'function ')
    .replaceAll('export async function ', 'async function ')
  const service = vm.runInNewContext(
    `${prepared}\n({queueReadingRewardEvent,flushReadingRewardEvents})`, sandbox
  )
  const event = { user_id: 'reader-1', reward_date: '2026-12-27', seconds_added: 30, active_seconds_after: 30 }
  assert.equal(service.queueReadingRewardEvent(event), true)
  assert.equal(await service.flushReadingRewardEvents(), false)
  assert.equal(await service.flushReadingRewardEvents(), true)
  assert.equal(received.length, 2)
  assert.deepEqual(JSON.parse(JSON.stringify(received[0])), JSON.parse(JSON.stringify(received[1])))
  assert.equal(await service.flushReadingRewardEvents(), true)
  assert.equal(received.length, 2)
  assert.equal(service.queueReadingRewardEvent({ ...event, seconds_added: Infinity }), false)
})

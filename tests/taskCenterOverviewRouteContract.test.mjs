import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../src/controllers/tasks.controller.js', import.meta.url), 'utf8')
const start = source.indexOf('export async function getTaskOverview(req, res)')
const end = source.indexOf('async function claimCheckInReward(', start)
const overview = source.slice(start, end)
const readRpc = readFileSync(new URL('../src/services/taskCenterReadRpc.service.js', import.meta.url), 'utf8')
const dailyAssignment = readFileSync(new URL('../src/services/taskCenterDailyStoryAssignment.service.js', import.meta.url), 'utf8')
const rewardSession = readFileSync(new URL('../src/services/readingRewardSessionAtomic.service.js', import.meta.url), 'utf8')
const history = readFileSync(new URL('../src/services/taskCenterSelectionHistory.service.js', import.meta.url), 'utf8')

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
})

test('selection history keeps bounded 50-entry pages and a single story title query', () => {
  assert.match(history, /const MAX_LIMIT = 50/)
  assert.match(history, /\.in\('id', ids\)/)
  assert.match(history, /\.limit\(MAX_LIMIT\)/)
  assert.doesNotMatch(history, /ids\.slice\(start, start \+ 30\)/)
})

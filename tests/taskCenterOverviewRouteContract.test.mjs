import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('../src/controllers/tasks.controller.js', import.meta.url), 'utf8')
const start = source.indexOf('export async function getTaskOverview(req, res)')
const end = source.indexOf('async function claimCheckInReward(', start)
const overview = source.slice(start, end)

test('critical read validation runs after Promise.allSettled and before wallet conversion', () => {
  assert.ok(start >= 0 && end > start)
  const allSettled = overview.indexOf('await Promise.allSettled(')
  const guard = overview.indexOf('assertTaskOverviewCriticalReads({')
  const wallet = overview.indexOf('publicWallet(wallet)')
  assert.ok(allSettled >= 0 && guard > allSettled && wallet > guard)
})

test('existing reward, assignments and cache flow are not redirected', () => {
  assert.match(overview, /getTaskOverviewSnapshot\(/)
  assert.match(overview, /getReaderReadingMissions\(userId, true\)/)
  assert.match(overview, /getTaskCenterDailyStoryAssignment\(\)/)
  assert.match(overview, /recordSmartAutoAfterResponse\(res, userId, readingMissions\)/)
})

test('integrity errors use existing HTTP 500 response and diagnostic stage only', () => {
  assert.match(overview, /task_overview_failed_stage/)
  assert.match(overview, /throw error/)
  assert.match(overview, /return res\.status\(500\)\.json\(/)
})

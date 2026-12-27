import {createGrowthStorageCleanup} from './growthStorageCleanup.js'
import {createGrowthAiRuntime} from './growthAiRuntime.js'
import {createGrowthJobCheckpoint} from './growthJobCheckpoint.js'
import {runScheduledReports} from './growthScheduledReports.js'
// Batch 09 — one bounded daily pass invoked by an EXISTING host tick.
// Importing/constructing this service does not create a timer or touch Supabase.
import { cambodiaDay, yesterday } from './growthConfig.js'
import { createDailySnapshotService } from './dailySnapshot.service.js'
import { createGrowthReportService } from './growthReport.service.js'
import { createProblemMemory } from './problemMemory.service.js'
import { createReaderRetentionService } from './readerRetention.service.js'
import { createSnapshotCleanupService } from './snapshotCleanup.service.js'

const TIME_ZONE = 'Asia/Phnom_Penh'
const HOUR_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23',
})

function localHour(now) {
  const hour = Number(HOUR_FORMAT.format(new Date(now)))
  if (!Number.isSafeInteger(hour) || hour < 0 || hour > 23) throw new RangeError('GROWTH_INVALID_CLOCK')
  return hour
}
function safeError(error, stage) {
  const code = /^[A-Z][A-Z0-9_]{2,64}$/.test(String(error?.code ?? ''))
    ? error.code : 'GROWTH_DAILY_JOB_FAILED'
  const db_code = /^[A-Z0-9]{4,8}$/.test(String(error?.dbCode ?? ''))
    ? error.dbCode : null
  return { status: 'failed', stage, code, ...(db_code ? { db_code } : {}) }
}
function ensureObservedReport(report, target) {
  if (!report || report.end !== target || !['observed', 'partial'].includes(report.status) ||
      !Array.isArray(report.diagnosis?.issues) || report.diagnosis.issues.length > 5) {
    throw Object.assign(new Error('GROWTH_DAILY_INVALID_REPORT'), { code: 'GROWTH_DAILY_INVALID_REPORT' })
  }
}

/**
 * The caller MUST use a single designated host process (no distributed lease
 * yet). All underlying DB operations are already bounded in Batches 03–06.
 * No backfill, retry loop, raw activity scan, or automatic action approval.
 */
export function createGrowthDailyJob({db, clock=Date.now, logger=console,
  services={}, cleanupEnabled=false, retentionEnabled=Boolean(db), runHour=7, env=process.env}={}) {
  if (!Number.isInteger(runHour) || runHour < 0 || runHour > 23) throw new RangeError('GROWTH_INVALID_RUN_HOUR')
  const snapshots = services.snapshots ?? createDailySnapshotService({db,clock})
  const reports = services.reports ?? createGrowthReportService({snapshots,clock})
  const memory = services.memory ?? createProblemMemory({db})
  const retention = retentionEnabled ? (services.retention ?? createReaderRetentionService({db,clock})) : null
  const cleanup = cleanupEnabled ? (services.cleanup ?? createSnapshotCleanupService({db,clock})) : null
  if (typeof snapshots.capture !== 'function' || typeof reports.report !== 'function' ||
      typeof memory.observe !== 'function' || (cleanupEnabled && typeof cleanup.runDaily !== 'function')) {
    throw new TypeError('GROWTH_DAILY_DEPENDENCIES_REQUIRED')
  }
  const checkpoint = services.checkpoint ?? (db ? createGrowthJobCheckpoint({db,clock}) : null)
  // AI is strictly opt-in. A disabled flag creates no AI service or database work.
  const ai = env.SHADOW_GROWTH_AI_ENABLED === 'true'
    ? (services.aiRuntime ?? createGrowthAiRuntime({db,clock,env})) : null
  if (ai && typeof ai.run !== 'function') throw new TypeError('GROWTH_AI_RUNTIME_REQUIRED')
  const storageCleanup = cleanupEnabled && db ? (services.storageCleanup ?? createGrowthStorageCleanup({db,clock})) : null
  let attemptedDay = null
  let result = null
  let running = null

  function state() {
    return Object.freeze({attempted_day:attemptedDay, running:Boolean(running),last_result:result})
  }
  function runDue() {
    if (running) return running
    const now = clock()
    const day = cambodiaDay(now)
    if (localHour(now) < runHour) return Promise.resolve(Object.freeze({status:'not_due',day}))
    if (attemptedDay === day) return Promise.resolve(Object.freeze({status:'already_attempted',day,previous:result?.status ?? null}))

    // Mark attempt BEFORE asynchronous I/O. One attempt per process/day;
    // failures are visible and are NOT retried on every hourly tick.
    attemptedDay = day
    const target = yesterday(now)
    let stage = 'job_checkpoint'
    let token = null
    running = (async () => {
      try {
        if (checkpoint) {
          token = await checkpoint.claim(day)
          if (!token) return (result=Object.freeze({status:'already_claimed',day,target}))
        }
        stage = 'snapshot_capture'
        const captured = await snapshots.capture(target)
        if (!captured || !['existing','persisted'].includes(captured.status) ||
            captured.snapshot?.date !== target) {
          throw Object.assign(new Error('GROWTH_DAILY_INVALID_SNAPSHOT'), {code:'GROWTH_DAILY_INVALID_SNAPSHOT'})
        }
        stage = 'daily_report'
        const report = await reports.report('daily',target)
        ensureObservedReport(report,target)
        let observedProblems = 0
        if (report.status === 'observed' && report.diagnosis.issues.length > 0) {
          stage = 'problem_memory'
          observedProblems = await memory.observe(report)
          if (!Number.isSafeInteger(observedProblems) || observedProblems < 0 ||
              observedProblems > report.diagnosis.issues.length) {
            throw Object.assign(new Error('GROWTH_DAILY_INVALID_MEMORY_RESULT'), {code:'GROWTH_DAILY_INVALID_MEMORY_RESULT'})
          }
        }
        let retentionStatus = 'disabled'
        if (retention) {
          stage = 'reader_retention'
          const measured = await retention.measure(target)
          if (measured?.target_date !== target || !Array.isArray(measured.results) || measured.results.length !== 3)
            throw Object.assign(Error('GROWTH_INVALID_RETENTION'),{code:'GROWTH_INVALID_RETENTION'})
          retentionStatus = measured.results.every(r=>r.status==='observed') ? 'observed' : 'partial'
        }
        stage = 'scheduled_reports'
        const scheduledReports = await runScheduledReports({day,target,reports,memory})
        let aiStatus = 'disabled'
        if (ai) {
          stage = 'ai_advisor'
          try {
            const aiResult = await ai.run(report)
            aiStatus = ['skipped','already_claimed','completed','failed'].includes(aiResult?.status)
              ? aiResult.status : 'failed'
          } catch (error) {
            // AI failure never blocks a valid daily snapshot or checkpoint finish.
            aiStatus = 'failed'
            logger.error?.('[GROWTH_AI_DAILY_FAILED]',{day,code:'GROWTH_AI_RUNTIME_FAILED'})
          }
        }
        let cleanupStatus = 'disabled' 
        if (cleanupEnabled) {
          stage = 'snapshot_cleanup'
          const cleanupResult = await cleanup.runDaily()
          if (!['completed','busy','already_completed'].includes(cleanupResult?.status)) {
            throw Object.assign(new Error('GROWTH_DAILY_INVALID_CLEANUP_RESULT'), {code:'GROWTH_DAILY_INVALID_CLEANUP_RESULT'})
          }
          cleanupStatus = cleanupResult.status
        }
        let storageCleanupStatus = 'disabled'
        if (storageCleanup && token) {
          try {
            const storageResult = await storageCleanup.runDaily()
            storageCleanupStatus = storageResult.status
            logger.info?.('[GROWTH_STORAGE_CLEANUP]',storageResult)
          } catch {
            storageCleanupStatus = 'failed'
            logger.error?.('[GROWTH_STORAGE_CLEANUP_FAILED]',{day,code:'GROWTH_STORAGE_CLEANUP_FAILED'})
          }
        }
        result = Object.freeze({status:report.status,day,target,snapshot:captured.status,
          issues_recorded:observedProblems,scheduled_reports:scheduledReports,retention:retentionStatus,ai:aiStatus,cleanup:cleanupStatus,storage_cleanup:storageCleanupStatus})
        stage = 'job_checkpoint_finish'
        if (token) await checkpoint.finish(day,token,result.status)
        logger.info?.('[GROWTH_DAILY_JOB]', {day,target,status:result.status,snapshot:result.snapshot,
          issues_recorded:observedProblems,scheduled_reports:scheduledReports,retention:retentionStatus,ai:aiStatus,cleanup:cleanupStatus,storage_cleanup:storageCleanupStatus})
        return result
      } catch(error) {
        result = Object.freeze({day,target,...safeError(error,stage)})
        if (token && stage !== 'job_checkpoint_finish') {
          try { await checkpoint.finish(day,token,'failed') } catch { logger.error?.('[GROWTH_CHECKPOINT_FINISH_FAILED]',{day}) }
        }
        logger.error?.('[GROWTH_DAILY_JOB_FAILED]',result)
        return result
      }
    })()
    return running.finally(()=>{running=null})
  }
  return Object.freeze({runDue,state})
}

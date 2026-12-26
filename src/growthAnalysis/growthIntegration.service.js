// Batch 09: opt-in server wiring. All flags default OFF.
// The caller supplies EXISTING Express, auth middleware, rate limiter and DB.
// A host's existing hourly maintenance tick invokes tick(); no timers here.
import { registerAdminGrowthRoutes } from '../routes/adminGrowthAnalysis.routes.js'
import { createGrowthApiRuntime } from './growthApiRuntime.js'
import { createGrowthDailyJob } from './growthDailyJob.service.js'

export function createGrowthIntegration({express,rateLimit,authenticate,db,
  env=process.env,clock=Date.now,logger=console,factories={}}={}) {
  const apiEnabled = env.SHADOW_GROWTH_API_ENABLED === 'true'
  const jobEnabled = env.SHADOW_GROWTH_DAILY_JOB_ENABLED === 'true'
  const cleanupEnabled = env.SHADOW_GROWTH_SNAPSHOT_CLEANUP_ENABLED === 'true'
  if (cleanupEnabled && !jobEnabled) throw new Error('GROWTH_CLEANUP_REQUIRES_DAILY_JOB')
  if (!apiEnabled && !jobEnabled) {
    return Object.freeze({router:null,api_enabled:false,job_enabled:false,
      tick:()=>Promise.resolve({status:'disabled'}),status:()=>({status:'disabled'})})
  }
  if (!db || typeof db.from !== 'function' || typeof db.rpc !== 'function')
    throw new TypeError('GROWTH_DB_REQUIRED')
  let router = null
  if (apiEnabled) {
    if (typeof express?.Router !== 'function' || typeof rateLimit !== 'function' ||
        typeof authenticate !== 'function') throw new TypeError('GROWTH_ROUTE_DEPENDENCIES_REQUIRED')
    const runtime = factories.createRuntime?.({db,clock}) ?? createGrowthApiRuntime({db,clock})
    router = registerAdminGrowthRoutes({router:express.Router(),rateLimit,
      authenticate,runtime,clock,logger})
  }
  const dailyJob = jobEnabled
    ? (factories.createJob?.({db,clock,logger,cleanupEnabled}) ??
      createGrowthDailyJob({db,clock,logger,cleanupEnabled}))
    : null
  if (dailyJob && typeof dailyJob.runDue !== 'function') throw new TypeError('GROWTH_DAILY_JOB_REQUIRED')
  return Object.freeze({router,api_enabled:apiEnabled,job_enabled:jobEnabled,
    tick:()=>dailyJob ? dailyJob.runDue() : Promise.resolve({status:'disabled'}),
    status:()=>Object.freeze({api_enabled:apiEnabled,job_enabled:jobEnabled,
      daily:dailyJob?.state?.() ?? null})})
}

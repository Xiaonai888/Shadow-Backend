import { infrastructureRunner, createInfrastructureRunner } from './runner.service.js'
import { inspectCloudflareConfiguration } from './cloudflareConfig.service.js'
import { inspectDeploymentProviders } from './deploymentInspection.service.js'
import { integrateDiagnosis } from './integratedDiagnosis.js'
import { createIncidentHistory } from './incidentHistory.js'
import { createConfigurationHistory } from './configurationHistory.js'
import { buildInfrastructureCheckpoint } from './persistence.service.js'

// Explicit execution only. Optional persistence; no startup side effects or repairs.
export function createInfrastructureDiagnostics({ env = process.env, runner, inspectCloudflare = inspectCloudflareConfiguration, inspectDeployments = inspectDeploymentProviders, now = Date.now, providerTtlMs = 1800000, ttlMs = 300000, forceCooldownMs = 60000, persistence = null } = {}) {
  runner ||= createInfrastructureRunner({env,now,ttlMs,forceCooldownMs})
  let incidents = createIncidentHistory({minimumIntervalMs:forceCooldownMs}), changes = createConfigurationHistory()
  let checkpoint = null, storage = {status:'UNKNOWN',code:'CHECKPOINT_NOT_CONNECTED'}
  async function restore() {
    if (!persistence || checkpoint) return false
    try {
      const loaded = await persistence.load()
      if (loaded?.status !== 'HEALTHY') { storage = {status:'UNKNOWN',code:loaded?.code || 'CHECKPOINT_READ_FAILED'}; return false }
      const i = createIncidentHistory({minimumIntervalMs:forceCooldownMs,checkpoint:loaded.payload?.incidents ?? null})
      const c = createConfigurationHistory({checkpoint:loaded.payload?.configuration ?? null})
      incidents = i; changes = c; checkpoint = loaded
      storage = {status:'HEALTHY',code:'CHECKPOINT_LOADED',revision:loaded.revision,updated_at:loaded.updated_at}
      return true
    } catch { storage = {status:'UNKNOWN',code:'CHECKPOINT_RESTORE_FAILED'}; return false }
  }
  async function persist() {
    if (!persistence || !checkpoint) return
    try {
      const saved = await persistence.save(checkpoint,buildInfrastructureCheckpoint(incidents,changes,now()))
      if (saved?.status === 'HEALTHY') {
        checkpoint = saved
        storage = {status:'HEALTHY',code:saved.code,revision:saved.revision,updated_at:saved.updated_at}
        return
      }
      storage = {status:'UNKNOWN',code:saved?.code || 'CHECKPOINT_WRITE_FAILED'}
    } catch { storage = {status:'UNKNOWN',code:'CHECKPOINT_WRITE_FAILED'} }
    // Reload durable state on the next fresh run, including after an ambiguous write.
    // Never replay a stale checkpoint over a more recent revision.
    checkpoint = null
  }
  let latest = null, providerCache = null, pending = null, completedAt = -Infinity
  const unknown = () => ({status:'UNKNOWN',code:'INSPECTION_EXECUTION_ERROR'})
  async function collect(force) {
    // Probes and provider inspection run sequentially to avoid multiplying concurrency.
    const restored = await restore()
    const report = await runner.run({force})
    incidents.observe(report)
    if (!providerCache || now() - providerCache.time >= providerTtlMs || now() < providerCache.time) {
      let configuration, deployments
      try { configuration = await inspectCloudflare({env}) } catch { configuration = {routes:unknown(),dns:unknown()} }
      try { deployments = await inspectDeployments({env}) } catch { deployments = {reader_vercel:unknown(),admin_vercel:unknown(),render:unknown()} }
      const time = now(), measured_at = new Date(time).toISOString()
      providerCache = {configuration,deployments,time,measured_at}
      changes.observe({configuration,deployments,measured_at})
    }
    const {configuration,deployments,measured_at:providerMeasuredAt} = providerCache
    if (restored) changes.observe({configuration,deployments,measured_at:providerMeasuredAt})
    await persist()
    completedAt = now()
    const storageLabel = storage.status === 'HEALTHY' ? 'supabase-checkpoint' : 'process-memory'
    latest = {schema_version:2, measured_at:report.measured_at, assembled_at:new Date(completedAt).toISOString(), scope:report.scope,
      probes:report.probes, configuration, deployments, provider_measured_at:providerMeasuredAt,
      diagnosis:integrateDiagnosis(report,configuration,deployments), history:{persistence:{...storage},incidents:{...incidents.snapshot(completedAt),storage:storageLabel},configuration:{...changes.snapshot(completedAt),storage:storageLabel}},
      limitations:['External monitoring is not connected.','HTTP checks do not execute browser JavaScript.','Provider observations may be cached; they do not prove the current live deployment or root cause.',...(storage.status === 'HEALTHY' ? [] : ['History is not durably verified. On reload, unsaved observations may be lost; gaps are possible.'])]}
    return latest
  }
  return {
    getLatest(){return latest ? structuredClone(latest) : null},
    async run({force=false}={}) {
      if(pending) return structuredClone(await pending)
      const age=now()-completedAt
      if(latest && age>=0 && age<(force?forceCooldownMs:ttlMs)) return structuredClone(latest)
      pending=collect(force)
      try{return structuredClone(await pending)} finally{pending=null}
    }
  }
}
export const infrastructureDiagnostics = createInfrastructureDiagnostics({runner:infrastructureRunner})

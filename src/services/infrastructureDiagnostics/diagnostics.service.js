import { infrastructureRunner, createInfrastructureRunner } from './runner.service.js'
import { inspectCloudflareConfiguration } from './cloudflareConfig.service.js'
import { inspectDeploymentProviders } from './deploymentInspection.service.js'
import { integrateDiagnosis } from './integratedDiagnosis.js'
import { createIncidentHistory } from './incidentHistory.js'
import { createConfigurationHistory } from './configurationHistory.js'

// Explicit execution only. No startup side effects, writes, repairs, or scheduled tasks.
export function createInfrastructureDiagnostics({ env = process.env, runner, inspectCloudflare = inspectCloudflareConfiguration, inspectDeployments = inspectDeploymentProviders, now = Date.now, providerTtlMs = 1800000, ttlMs = 300000, forceCooldownMs = 60000 } = {}) {
  runner ||= createInfrastructureRunner({env,now,ttlMs,forceCooldownMs})
  const incidents = createIncidentHistory({minimumIntervalMs:forceCooldownMs}), changes = createConfigurationHistory()
  let latest = null, providerCache = null, pending = null, completedAt = -Infinity
  const unknown = () => ({status:'UNKNOWN',code:'INSPECTION_EXECUTION_ERROR'})
  async function collect(force) {
    // Probes and provider inspection run sequentially to avoid multiplying concurrency.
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
    completedAt = now()
    latest = {schema_version:2, measured_at:report.measured_at, assembled_at:new Date(completedAt).toISOString(), scope:report.scope,
      probes:report.probes, configuration, deployments, provider_measured_at:providerMeasuredAt,
      diagnosis:integrateDiagnosis(report,configuration,deployments), history:{incidents:incidents.snapshot(completedAt),configuration:changes.snapshot(completedAt)},
      limitations:['External monitoring is not connected.','HTTP checks do not execute browser JavaScript.','Provider observations may be cached; they do not prove the current live deployment or root cause.','History is bounded process-memory; it is lost on restart until persistence is connected.']}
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

import { buildInfrastructureTargets } from './targets.js'
import { probeInfrastructureTarget } from './probe.service.js'
import { classifyInfrastructure } from './classifier.js'

// No timer, database writes, automatic repairs or startup network activity.
export function createInfrastructureRunner({ env = process.env, probe = probeInfrastructureTarget, now = Date.now, ttlMs = 300000, forceCooldownMs = 60000 } = {}) {
  let latest = null
  let completedAt = 0
  let pending = null
  async function collect() {
    const targets = buildInfrastructureTargets(env)
    const probes = new Array(targets.length)
    let cursor = 0
    async function worker() {
      while (cursor < targets.length) {
        const index = cursor++
        const target = targets[index]
        try { probes[index] = await probe(target, { env, timeoutMs: 8000 }) }
        catch { probes[index] = { id: target.id, status: 'UNKNOWN', code: 'PROBE_EXECUTION_ERROR', latency_ms: null } }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, () => worker()))
    const measured = now()
    const report = { schema_version: 1, measured_at: new Date(measured).toISOString(), scope: 'backend-network', probes, diagnosis: classifyInfrastructure(probes), limitations: ['External monitoring not yet connected.', 'Worker route configuration is not inspected by this batch.', 'HTTP checks do not execute browser JavaScript.'] }
    latest = report
    completedAt = measured
    return report
  }
  return {
    getLatest() { return latest ? structuredClone(latest) : null },
    async run({ force = false } = {}) {
      if (pending) return structuredClone(await pending)
      const age = now() - completedAt
      if (latest && age >= 0 && age < (force ? forceCooldownMs : ttlMs)) return structuredClone(latest)
      pending = collect()
      try { return structuredClone(await pending) } finally { pending = null }
    },
  }
}

export const infrastructureRunner = createInfrastructureRunner()

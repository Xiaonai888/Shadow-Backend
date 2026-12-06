import { createSeoMaintenanceSource } from './seoMaintenanceSource.service.js'
import { createSeoMaintenanceRunner } from './seoMaintenanceRunner.service.js'
import { maintenanceError } from './seoMaintenancePolicy.service.js'

// Wiring entry point for a future trusted job only. Do not mount in server.js or
// expose as an HTTP handler. No polling, triggers, activation or cloud publication.
// Pruning must be invoked separately after a verified atomic edge publication;
// do not use a downloaded revision as an acknowledgement.
export function createSeoMaintenanceRuntime({ supabase, env = process.env } = {}) {
  if (env.SHADOW_SEO_MAINTENANCE_ENABLED !== 'true') return Object.freeze({
    enabled: false,
    async run() { throw maintenanceError('SEO_MAINTENANCE_DISABLED') },
  })
  const runner = createSeoMaintenanceRunner({ source: createSeoMaintenanceSource(supabase) })
  return Object.freeze({ enabled: true, async run(job) { return runner.run(job) } })
}

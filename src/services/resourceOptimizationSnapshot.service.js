import { getResourceOptimizationEvidenceSnapshot } from './resourceOptimizationEvidence.service.js'
import { buildResourceOptimizationAdvisor } from './resourceOptimizationAdvisor.service.js'
import { getSystemUsageCurrentSnapshot } from './systemUsageMonitor.service.js'
import { buildWorkerOptimizationReview } from './workerOptimizationReview.service.js'
import { getWorkerRuntimeObservationsSnapshot } from './workerRuntimeObservations.service.js'

export function getResourceOptimizationSnapshot(options = {}) {
  const evidence = getResourceOptimizationEvidenceSnapshot(options)
  // On-demand read of existing process-local measurements; no DB/network, timers or writes.
  const worker_optimization = buildWorkerOptimizationReview(getSystemUsageCurrentSnapshot())
  const worker_runtime = getWorkerRuntimeObservationsSnapshot()
  return {
    generated_at: new Date(Number.isFinite(options.now) ? options.now : Date.now()).toISOString(),
    evidence,
    advisor: buildResourceOptimizationAdvisor(evidence),
    worker_optimization,
    worker_runtime,
  }
}

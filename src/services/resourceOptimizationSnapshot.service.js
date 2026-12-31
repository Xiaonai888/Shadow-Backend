import { getResourceOptimizationEvidenceSnapshot } from './resourceOptimizationEvidence.service.js'
import { buildResourceOptimizationAdvisor } from './resourceOptimizationAdvisor.service.js'
import { getSystemUsageCurrentSnapshot } from './systemUsageMonitor.service.js'
import { buildWorkerOptimizationReview } from './workerOptimizationReview.service.js'

export function getResourceOptimizationSnapshot(options = {}) {
  const evidence = getResourceOptimizationEvidenceSnapshot(options)
  // Read an existing process-local summary only when the admin requests the report.
  // No new background loop, network call, table or persisted metric.
  const worker_optimization = buildWorkerOptimizationReview(getSystemUsageCurrentSnapshot())
  return {
    generated_at: new Date(Number.isFinite(options.now) ? options.now : Date.now()).toISOString(),
    evidence,
    advisor: buildResourceOptimizationAdvisor(evidence),
    worker_optimization,
  }
}

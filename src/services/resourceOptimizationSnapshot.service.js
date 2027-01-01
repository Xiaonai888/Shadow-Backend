import { getResourceOptimizationEvidenceSnapshot } from './resourceOptimizationEvidence.service.js'
import { buildResourceOptimizationAdvisor } from './resourceOptimizationAdvisor.service.js'
import { getSystemUsageCurrentSnapshot } from './systemUsageMonitor.service.js'
import { buildWorkerOptimizationReview } from './workerOptimizationReview.service.js'
import { getWorkerRuntimeObservationsSnapshot } from './workerRuntimeObservations.service.js'
import { buildWorkerOptimizationAssessment } from './workerOptimizationAssessment.service.js'

export function getResourceOptimizationSnapshot(options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const evidence = getResourceOptimizationEvidenceSnapshot(options)
  // On-demand read of existing process-local measurements; no DB/network, timers or writes.
  const worker_runtime = getWorkerRuntimeObservationsSnapshot({ now })
  const worker_optimization = buildWorkerOptimizationReview(getSystemUsageCurrentSnapshot(), { runtime: worker_runtime })
  const worker_assessment = buildWorkerOptimizationAssessment(worker_runtime, worker_optimization)
  return {
    generated_at: new Date(now).toISOString(),
    evidence,
    advisor: buildResourceOptimizationAdvisor(evidence),
    worker_optimization,
    worker_runtime,
    worker_assessment,
  }
}

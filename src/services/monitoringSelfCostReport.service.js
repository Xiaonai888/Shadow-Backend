// Passive Resource & Cost diagnostics for already-instrumented monitoring modules.
// This module performs no polling, DB writes, provider requests or sampling.
// Importing the modules is deferred until an existing report is explicitly built.
const COLLECTORS = Object.freeze([
  ['usage_monitor', './systemUsageMonitor.service.js', 'getSystemUsageSelfCost'],
  ['archive_index', './systemUsageArchiveIndex.service.js', 'getSystemUsageArchiveIndexSelfCost'],
  ['archive_pipeline', './systemUsageArchivePipeline.service.js', 'getSystemUsageArchivePipelineSelfCost'],
  ['archive_storage', './systemUsageArchiveStorage.service.js', 'getSystemUsageArchiveStorageSelfCost'],
  ['daily_summary', './systemUsageDailySummaryStore.service.js', 'getSystemUsageDailySummaryStoreSelfCost'],
  ['report_bundle', './systemUsageReportBundle.service.js', 'getSystemUsageReportBundleSelfCost'],
  ['snapshot_persistence', './systemUsagePersistence.service.js', 'getSystemUsagePersistenceSelfCost'],
  ['usage_rollup', './systemUsageRollup.service.js', 'getSystemUsageRollupSelfCost'],
  ['incident_monitoring', './systemUsageIncident.service.js', 'getSystemUsageIncidentSelfCost'],
  ['completed_hour', './systemUsageCompletedHour.service.js', 'getSystemUsageCompletedHourSelfCost'],
  ['provider_sync', './resourceCostProviderSync.service.js', 'getResourceCostProviderSyncSelfCost'],
])

const positive = (value) => value !== null && value !== undefined && value !== '' &&
  Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null

export function normalizeMonitoringSelfCost(moduleName, snapshot = {}) {
  const entries = Object.entries(snapshot?.operations || {}).slice(0, 64)
  return {
    module: moduleName,
    status: 'observed',
    process_started_at: snapshot.process_started_at || snapshot.started_at || null,
    measurement: snapshot.measurement || 'unknown',
    operations: entries.map(([name, value]) => ({
      operation: name,
      calls: positive(value?.attempts ?? value?.calls),
      successes: positive(value?.successes ?? value?.success),
      errors: positive(value?.errors),
      in_flight: positive(value?.in_flight),
      elapsed_ms_inclusive: positive(value?.elapsed_ms ?? value?.total_ms),
      max_ms: positive(value?.max_ms),
      observed_bytes: positive(value?.observed_bytes),
    })),
  }
}

// All totals are per-operation observations. Operations can nest or overlap;
// NEVER sum operation counts, elapsed times, or observed bytes into a provider bill.
export async function getMonitoringSelfCostReport({
  load = (path) => import(path),
  collectors = COLLECTORS,
  at = new Date(),
} = {}) {
  const results = await Promise.all(collectors.map(async ([name, path, getter]) => {
    try {
      const module = await load(path)
      if (typeof module?.[getter] !== 'function') return { module: name, status: 'getter_unavailable', operations: [] }
      return normalizeMonitoringSelfCost(name, module[getter]())
    } catch (_) {
      // Monitoring may be unavailable; never block generation of the main cost report.
      return { module: name, status: 'collector_unavailable', operations: [] }
    }
  }))
  const observed = results.filter((result) => result.status === 'observed').length
  return {
    schema: 'shadow-monitoring-self-cost-v1',
    observed_at: new Date(at).toISOString(),
    observation_scope: 'current_backend_process_since_each_module_start',
    requested_report_period_applies: false,
    billed_cost_usd: null,
    provider_request_count: null,
    cpu_time_ms: null,
    note: 'Wall-clock operation timers are inclusive and may overlap. These are not unique Supabase queries, HTTP requests, CPU usage, network egress, historical intervals or invoices. Null means unknown, not zero.',
    collection_overhead: 'on_demand_in_existing_report; no new recurring task or database write',
    coverage: { total_modules: collectors.length, observed_modules: observed, unavailable_modules: collectors.length - observed },
    modules: results,
  }
}

export function monitoringSelfCostRows(report) {
  const rows = []
  for (const module of report?.modules || []) {
    if (module.status !== 'observed') {
      rows.push({ module: module.module, status: module.status, operation: '', calls: null,
        successes: null, errors: null, in_flight: null, elapsed_ms_inclusive: null,
        max_ms: null, observed_bytes: null, process_started_at: null,
        note: 'Module could not be read; unknown, not zero.' })
      continue
    }
    for (const item of module.operations) {
      rows.push({ ...item, module: module.module, status: module.status,
        process_started_at: module.process_started_at,
        note: 'Process-lifetime inclusive operation observation, NOT an additional DB request or billed cost.' })
    }
  }
  return rows
}

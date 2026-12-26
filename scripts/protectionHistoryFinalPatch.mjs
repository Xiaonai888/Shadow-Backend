import { patchObserver, patchScheduler, patchRoutes } from './integrateProtectionHistory.mjs'
export function finalScheduler(source) {
  // Batch 04's anchor can match inside an exported declaration.
  const broken='export const tickProtectionHistory = createProtectionHistoryTick(protectionHistory)\n\nasync function persistSystemUsageSnapshot() {'
  const fixed='const tickProtectionHistory = createProtectionHistoryTick(protectionHistory)\n\nexport async function persistSystemUsageSnapshot() {'
  const wasExported=source.includes('export async function persistSystemUsageSnapshot() {')||source.includes(broken)
  const result=patchScheduler(source).replace(broken,fixed)
  if(wasExported&&!result.includes('export async function persistSystemUsageSnapshot() {'))throw Error('Scheduler export lost')
  if((result.match(/void tickProtectionHistory\(now\)/g)||[]).length!==1)throw Error('Unexpected scheduler hook count')
  return result
}
export const targets=[['src/services/protectionReport.service.js',patchObserver],['src/services/systemUsagePersistence.service.js',finalScheduler],['src/routes/adminSearchInsights.routes.js',patchRoutes]]

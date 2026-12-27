import { patchObserver, patchScheduler, patchRoutes } from './integrateProtectionHistory.mjs'
export function finalScheduler(source) {
  const wasExported = source.includes('export async function persistSystemUsageSnapshot() {') || source.includes('export const tickProtectionHistory = createProtectionHistoryTick(protectionHistory)')
  const result = patchScheduler(source)
  if(wasExported&&!result.includes('export async function persistSystemUsageSnapshot() {'))throw Error('Scheduler export lost')
  if((result.match(/void tickProtectionHistory\(now\)/g)||[]).length!==1)throw Error('Unexpected scheduler hook count')
  return result
}
export const targets=[['src/services/protectionReport.service.js',patchObserver],['src/services/systemUsagePersistence.service.js',finalScheduler],['src/routes/adminSearchInsights.routes.js',patchRoutes]]

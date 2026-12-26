import { readFileSync, existsSync } from 'node:fs'
export function preflight(root) {
 const required=['SQL/20261226_protection_report_history_v1.sql','src/services/protectionReportHistoryModel.service.js','src/services/protectionReportHistoryStore.service.js','src/services/protectionReportHistoryRuntime.service.js','src/services/protectionReportHistoryIntegration.service.js','src/services/protectionReportHistoryTick.service.js','src/controllers/adminProtectionHistory.controller.js','src/services/systemUsageHistoryCache.service.js','scripts/integrateProtectionHistory.mjs']
 for(const path of required)if(!existsSync(new URL(path,root)))throw Error('Missing '+path)
 const pkg=JSON.parse(readFileSync(new URL('package.json',root),'utf8'))
 if(pkg.type!=='module')throw Error('Expected ES module Backend')
 return required.length
}

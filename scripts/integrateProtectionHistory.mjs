import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
function once(s,a,b){if(s.includes(b))return s;if(s.split(a).length!==2)throw Error('Integration anchor missing or ambiguous: '+a);return s.replace(a,b)}
export function patchObserver(s){
  s=once(s,'    prune(now)\n    const from =','    // Historical reads must not prune newer buckets.\n    const from =')
  const addition=`\nexport function getClosedProtectionReport({from,to}) {\n  const start=Date.parse(from), end=Date.parse(to)\n  if (!Number.isFinite(start)||end-start!==15*MINUTE||start%(15*MINUTE)!==0||end>Date.now()) throw new RangeError('Invalid closed window')\n  return monitor.snapshot({minutes:15,now:end-1,diagnosticEnabled:String(process.env.TRAFFIC_DIAGNOSTIC_ENABLED ?? 'true').trim().toLowerCase()!=='false',memberEnabled:process.env.SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED==='true'})\n}\n`
  if(!s.includes('export function getClosedProtectionReport('))s+=addition
  return s
}
export function patchScheduler(s){
  const imports="import { protectionHistory } from './protectionReportHistoryIntegration.service.js'\nimport { createProtectionHistoryTick } from './protectionReportHistoryTick.service.js'\n"
  if(!s.includes(imports))s=imports+s
  const declaration = 'const tickProtectionHistory = createProtectionHistoryTick(protectionHistory)'
  const broken = 'export ' + declaration + '\n\nasync function persistSystemUsageSnapshot() {'
  const fixed = declaration + '\n\nexport async function persistSystemUsageSnapshot() {'
  if (s.includes(broken)) s = s.replace(broken, fixed)
  const matches = [...s.matchAll(/^(?:export )?async function persistSystemUsageSnapshot\(\) \{/gm)]
  if (matches.length !== 1) throw Error('Missing or ambiguous scheduler declaration')
  const count = s.split(declaration).length - 1
  if (count > 1) throw Error('Duplicate scheduler declaration; restore original before applying')
  if (count === 0) s = s.replace(matches[0][0], declaration + '\n\n' + matches[0][0])
  return once(s,'    const windowEnd = alignedWindowEnd(now)\n\n    const initial =','    const windowEnd = alignedWindowEnd(now)\n    void tickProtectionHistory(now)\n\n    const initial =')
}
export function patchRoutes(s){
  const imp="import { getAdminProtectionHistory } from '../controllers/adminProtectionHistory.controller.js'\n"
  if(!s.includes(imp))s=imp+s
  return once(s,"router.get('/protection-report',", "router.get('/protection-report/history', requireAdminPermission('system_control.view'), adminSearchReadLimit, getAdminProtectionHistory)\nrouter.get('/protection-report',")
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const files=[['src/services/protectionReport.service.js',patchObserver],['src/services/systemUsagePersistence.service.js',patchScheduler],['src/routes/adminSearchInsights.routes.js',patchRoutes]]
  try{const changes=files.map(([p,fn])=>{const old=readFileSync(p,'utf8');return [p,old,fn(old)]});for(const [p,old,next] of changes){if(process.argv.includes('--apply')&&old!==next)writeFileSync(p,next);console.log(p,old===next?'already integrated':process.argv.includes('--apply')?'updated':'ready')} }catch(e){console.error(e.message);process.exitCode=1}
}

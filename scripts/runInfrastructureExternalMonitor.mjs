import { appendFile, writeFile } from 'node:fs/promises'
import { runExternalMonitor } from './infrastructureExternalMonitor.mjs'
try {
  const report=await runExternalMonitor()
  await writeFile('InfrastructureExternalHealth.json',JSON.stringify(report,null,2)+'\n')
  const lines=['## Shadow external infrastructure check','',`Status: **${report.status}**`, `Measured: ${report.measured_at}`, '', '| Check | First | Recheck |','|---|---|---|',...report.first_checks.map(p=>`| ${p.id} | ${p.status} (${p.code}) | ${report.rechecks.find(r=>r.id===p.id)?.status || '—'} |`),'', 'Confirmed failed checks: '+(report.confirmed_failed_checks.join(', ')||'none'),'','Public-only checks; see the internal System Control for storage and provider configuration evidence.']
  if(process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n')
  console.log(lines.join('\n'))
  if(report.status==='FAILED') process.exitCode=1
} catch {console.error('EXTERNAL_MONITOR_EXECUTION_FAILED');process.exitCode=2}

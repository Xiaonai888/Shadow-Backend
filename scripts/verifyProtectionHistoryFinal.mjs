import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { targets } from './protectionHistoryFinalPatch.mjs'
import { preflight } from './protectionHistoryPreflight.mjs'
const root = new URL('../', import.meta.url)
function run(args){const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',env:{...process.env,SHADOW_PROTECTION_HISTORY_ENABLED:'false'}});if(r.status!==0)throw Error('Verification failed: '+args.join(' '))}
try {
 preflight(root)
 const files=targets.map(([p])=>[new URL(p,root),readFileSync(new URL(p,root),'utf8')])
 try {
  run(['scripts/finalizeProtectionHistory.mjs','--apply'])
  for(const [path,patch] of targets){const s=readFileSync(new URL(path,root),'utf8');if(patch(s)!==s)throw Error('Non-idempotent patch: '+path)}
  run(['--test','tests/protectionReport.test.mjs','tests/protectionReportHistory.test.mjs','tests/protectionReportHistoryIntegration.test.mjs','tests/protectionHistoryFinalPatch.test.mjs','tests/protectionHistoryClosedWindow.test.mjs','tests/protectionHistoryRouteContract.test.mjs','tests/protectionHistorySqlContract.test.mjs'])
 } finally {for(const [url,source] of files)writeFileSync(url,source)}
 console.log('Verification passed; original sources restored. No production SQL or deployment.')
} catch(e){console.error(e.message);process.exitCode=1}

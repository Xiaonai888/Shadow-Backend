// Additive, fail-closed Stage 3 startup installer. No import-time writes or network.
// Run from Shadow-Backend root: node scripts/applyAiContentStage3Startup.mjs --check
// and, only after checking the output: ... --apply
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {dirname,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const importAnchor="import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'";
const mountAnchor="app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)";
const startAnchor='  void adminAutoPostBootstrap.start()';
const importLines=`import { createContentBootstrap } from './src/services/adminAIContent/bootstrap.js'\nimport { createAdminAIContentRouter } from './src/routes/adminAIContent.routes.js'\nimport { decryptSocialToken } from './src/services/socialMedia/tokenVault.service.js'\n`;
const mountLines=`// Isolated AI Content Admin API; reuse the existing encrypted token vault.\nconst adminAIContentBootstrap = createContentBootstrap({db:lifecycleSupabase,decryptToken:decryptSocialToken})\napp.use('/api/admin/ai-content', createAdminAIContentRouter(() => adminAIContentBootstrap.getService()))\n`;
const startLines=`  // Default OFF: no AI Content timers or provider calls unless explicitly enabled.\n  void adminAIContentBootstrap.start().then(ok => {\n    if (process.env.ADMIN_AI_CONTENT_ENABLED === 'true' && !ok) console.error('AIC_STARTUP_NOT_READY')\n  }).catch(() => console.error('AIC_STARTUP_FAILED'))\n`;
const changeId='SHADOW_AI_CONTENT_STAGE3_STARTUP_20270101';
const entry=Object.freeze({
  changeId,featureId:'SHADOW_AI_CONTENT_AUTO_POST',kind:'feature',appImpact:'review',
  summary:'Add an isolated Admin AI Content server mount with dynamic unavailable-service resolver and explicitly gated startup lifecycle. Stage 2 readiness remains mandatory; any Stage 3 worker additionally requires service-role-only Stage 3 readiness RPC. Timers default OFF. Publish worker reuses the existing AES-GCM Meta token vault and cannot activate without an injected credential resolver. Provider requests are re-gated immediately before sending. This is additive to existing Admin Auto Post; no existing public or reader routes change. Backend startup depends on the complete Stage 2 and Stage 3 module files being installed; deployment, Admin UI verification and live Facebook integration remain pending.',
  paths:[
    'src/services/adminAIContent/bootstrap.js',
    'src/services/adminAIContent/facebookTextPublisher.js',
    'src/services/adminAIContent/runtime.js',
    'src/services/adminAIContent/publishWorker.test.mjs',
    'src/services/adminAIContent/readiness.js',
    'src/services/adminAIContent/startupIntegration.test.mjs',
    'scripts/applyAiContentStage3Startup.mjs',
    'sql/20270101_admin_ai_content_stage3_readiness_v1.sql',
    'server.js','feature-sync/api-changes.json',
  ],
  tests:'Local offline Node tests and syntax checks; installer fixture tested. SQL not executed against Supabase. Live server boot, protected reader route regression, credentials and provider publishing not verified. All workers default OFF.',
});
function once(src,anchor,insert){
  if(src.split(anchor).length!==2)throw Error('AIC_STARTUP_ANCHOR_MISMATCH: '+anchor);
  return src.replace(anchor,insert+anchor);
}
// Match the exact wiring contract, independent of pretty-printing and line breaks.
// Reuse this validator for idempotence, final verification and ledger-only mode.
const wiringRules=Object.freeze([
  ['bootstrap import', /^import\s+\{\s*createContentBootstrap\s*\}\s+from\s+['"]\.\/src\/services\/adminAIContent\/bootstrap\.js['"]\s*;?\s*$/gm],
  ['router import', /^import\s+\{\s*createAdminAIContentRouter\s*\}\s+from\s+['"]\.\/src\/routes\/adminAIContent\.routes\.js['"]\s*;?\s*$/gm],
  ['token vault import', /^import\s+\{\s*decryptSocialToken\s*\}\s+from\s+['"]\.\/src\/services\/socialMedia\/tokenVault\.service\.js['"]\s*;?\s*$/gm],
  ['bootstrap injection', /\bconst\s+adminAIContentBootstrap\s*=\s*createContentBootstrap\s*\(\s*\{\s*db\s*:\s*lifecycleSupabase\s*,\s*decryptToken\s*:\s*decryptSocialToken\s*,?\s*\}\s*\)/g],
  ['API mount', /\bapp\s*\.\s*use\s*\(\s*['"]\/api\/admin\/ai-content['"]\s*,\s*createAdminAIContentRouter\s*\(\s*\(\s*\)\s*=>\s*adminAIContentBootstrap\s*\.\s*getService\s*\(\s*\)\s*\)\s*\)/g],
  ['gated startup', /\bvoid\s+adminAIContentBootstrap\s*\.\s*start\s*\(\s*\)/g],
  ['legacy mount', /\bapp\s*\.\s*use\s*\(\s*['"]\/api\/admin\/auto-post['"]\s*,\s*adminAutoPostBootstrap\s*\.\s*router\s*\)/g],
  ['legacy startup', /\bvoid\s+adminAutoPostBootstrap\s*\.\s*start\s*\(\s*\)/g],
]);
export function inspectInstalledServer(src){
  if(typeof src!=='string')return {complete:false,missing:['server text'],signals:false};
  const missing=[];
  for(const [name,pattern] of wiringRules){
    const found=src.match(pattern)?.length??0;
    if(found!==1)missing.push(name+(found>1?' duplicated':''));
  }
  // Signals prevent treating a partly installed or hand-edited mount as fresh.
  const signals=/\b(?:createContentBootstrap|createAdminAIContentRouter|adminAIContentBootstrap|decryptSocialToken)\b|['"]\/api\/admin\/ai-content['"]/.test(src);
  return {complete:missing.length===0,missing,signals};
}
function requireInstalledServer(server,code='AIC_FINAL_WIRING_INVALID'){
  const result=inspectInstalledServer(server);
  if(!result.complete)throw Error(code+': '+result.missing.join(', '));
  return result;
}
export function patchServer(src){
  if(typeof src!=='string'||!src.includes('const adminAutoPostBootstrap = createAdminAutoPostBootstrap(')||!src.includes("import { supabase as lifecycleSupabase } from './src/config/supabase.js'"))throw Error('AIC_SERVER_BASELINE_MISMATCH');
  const state=inspectInstalledServer(src);
  if(state.complete)return src;
  if(state.signals)throw Error('AIC_PARTIAL_INSTALLATION_REVIEW_REQUIRED: '+state.missing.join(', '));
  let patched=once(src,importAnchor,importLines);
  patched=once(patched,mountAnchor,mountLines);
  patched=once(patched,startAnchor,startLines);
  requireInstalledServer(patched);
  if(patched===src)throw Error('AIC_NO_CHANGE');
  return patched;
}
export function patchLedger(src){
  let doc;try{doc=JSON.parse(src)}catch{throw Error('AIC_LEDGER_JSON_INVALID')}
  if(doc?.schemaVersion!==1||doc.repository!=='Xiaonai888/Shadow-Backend'||!Array.isArray(doc.changes))throw Error('AIC_LEDGER_SCHEMA_MISMATCH');
  const paths=['src/services/adminAIContent/masterControl.js','src/services/adminAIContent/runtime.js','src/routes/adminAIContent.routes.js','src/services/adminAIContent/publishWorker.js','src/services/adminAIContent/publishStore.js','src/services/adminAIContent/publishHistory.js','sql/20270101_admin_ai_content_master_v1.sql','sql/20270101_admin_ai_content_reconcile_v1.sql','sql/20270101_admin_ai_content_error_history_v1.sql'];
  const updated={...entry,paths:[...new Set([...entry.paths,...paths])],summary:entry.summary+' Includes master controls, manual reconciliation and allowlisted publish error history; no raw provider errors stored.'};
  const index=doc.changes.findIndex(e=>e.changeId===changeId);
  if(index>=0){
    // Never rewrite historical declarations, even if they came from another stage.
    // If the record already exists, the startup wiring is idempotent.
    return src;
  }
  doc.changes.push(updated);
  return JSON.stringify(doc,null,2)+'\n';
}
// Walk only local relative imports; guarantees missing required modules prevent the
// server edit. Does not download packages, install dependencies, or run code.
export function missingLocalImports(root,starts=[
  'src/services/adminAIContent/bootstrap.js','src/routes/adminAIContent.routes.js',
]){
  const queue=[...starts],seen=new Set(),missing=new Set();
  while(queue.length){
    const item=queue.shift();
    if(seen.has(item))continue;
    seen.add(item);
    const full=resolve(root,item);
    if(!existsSync(full)){missing.add(item);continue}
    const content=readFileSync(full,'utf8');
    for(const match of content.matchAll(/\bimport\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)){
      const spec=match[1];
      const dest=resolve(dirname(full),spec+(spec.endsWith('.js')||spec.endsWith('.mjs')||spec.endsWith('.cjs')?'':'.js'));
      const name=relative(root,dest).replace(/\\/g,'/');
      if(name.startsWith('../')||name.startsWith('/'))throw Error('AIC_IMPORT_OUTSIDE_REPO');
      queue.push(name);
    }
  }
  return [...missing].sort();
}
export function planInstall(root){
  const serverFile=resolve(root,'server.js');
  const ledgerFile=resolve(root,'feature-sync/api-changes.json');
  const missing=missingLocalImports(root);
  if(!existsSync(resolve(root,'src/services/socialMedia/tokenVault.service.js')))
    missing.push('src/services/socialMedia/tokenVault.service.js');
  if(!existsSync(serverFile))missing.push('server.js');
  if(!existsSync(ledgerFile))missing.push('feature-sync/api-changes.json');
  if(missing.length)return {ready:false,missing:[...new Set(missing)].sort()};
  const server=readFileSync(serverFile,'utf8'),ledger=readFileSync(ledgerFile,'utf8');
  const nextServer=patchServer(server),nextLedger=patchLedger(ledger);
  return {ready:true,files:{serverFile,ledgerFile},before:{server,ledger},after:{server:nextServer,ledger:nextLedger},changed:{server:nextServer!==server,ledger:nextLedger!==ledger}};
}
export function verifyInstall(plan){
  if(!plan?.ready)throw Error('AIC_DEPENDENCIES_MISSING');
  requireInstalledServer(readFileSync(plan.files.serverFile,'utf8'));
  const data=JSON.parse(readFileSync(plan.files.ledgerFile,'utf8'));
  if(!Array.isArray(data.changes)||data.changes.filter(e=>e.changeId===changeId&&e.paths?.includes('server.js')).length!==1)
    throw Error('AIC_FEATURE_SYNC_DECLARATION_MISSING');
  return {verified:true,masterDefault:'OFF',route:'/api/admin/ai-content'};
}
// For owners who manually edit server.js, update ONLY the feature-sync ledger.
export function applyLedgerOnly(plan){
  if(!plan?.ready)throw Error('AIC_DEPENDENCIES_MISSING');
  if(plan.changed.server)throw Error('AIC_SERVER_MANUAL_EDIT_REQUIRED');
  if(readFileSync(plan.files.serverFile,'utf8')!==plan.before.server
     ||readFileSync(plan.files.ledgerFile,'utf8')!==plan.before.ledger)
    throw Error('AIC_FILES_CHANGED_DURING_INSTALL');
  requireInstalledServer(plan.before.server,'AIC_SERVER_MANUAL_EDIT_REQUIRED');
  const planned=JSON.parse(plan.after.ledger);
  if(!Array.isArray(planned.changes)||planned.changes.filter(e=>e.changeId===changeId&&e.paths?.includes('server.js')).length!==1)
    throw Error('AIC_FEATURE_SYNC_DECLARATION_MISSING');
  if(plan.changed.ledger)writeFileSync(plan.files.ledgerFile,plan.after.ledger,'utf8');
  return verifyInstall(plan);
}
export function applyInstall(plan){
  if(!plan?.ready)throw Error('AIC_DEPENDENCIES_MISSING');
  const {serverFile,ledgerFile}=plan.files;
  if(readFileSync(serverFile,'utf8')!==plan.before.server||readFileSync(ledgerFile,'utf8')!==plan.before.ledger)throw Error('AIC_FILES_CHANGED_DURING_INSTALL');
  try{
    if(plan.changed.server)writeFileSync(serverFile,plan.after.server,'utf8');
    if(plan.changed.ledger)writeFileSync(ledgerFile,plan.after.ledger,'utf8');
  }catch(err){
    // Best-effort rollback for a failed disk write; owner should still check git diff.
    try{writeFileSync(serverFile,plan.before.server,'utf8')}catch{}
    try{writeFileSync(ledgerFile,plan.before.ledger,'utf8')}catch{}
    throw err;
  }
}
async function main(){
  const arg=process.argv[2];
  if(!['--check','--apply','--verify','--ledger-only'].includes(arg))throw Error('USAGE: --check, --apply, --verify OR --ledger-only');
  const root=process.cwd();
  const plan=planInstall(root);
  if(!plan.ready){console.error('AIC_MISSING_REQUIRED_FILES\n'+plan.missing.join('\n'));process.exitCode=2;return}
  console.log(JSON.stringify({mode:arg,serverChange:plan.changed.server,ledgerChange:plan.changed.ledger,featureFlag:'ADMIN_AI_CONTENT_ENABLED',workersDefault:'OFF'}));
  if(arg==='--apply'){applyInstall(plan);console.log('AIC_STAGE3_STARTUP_PATCH_APPLIED');console.log(JSON.stringify(verifyInstall(plan)))}
  if(arg==='--ledger-only'){console.log('AIC_FEATURE_SYNC_LEDGER_UPDATED');console.log(JSON.stringify(applyLedgerOnly(plan)))}
  if(arg==='--verify'){console.log(JSON.stringify(verifyInstall(plan)))}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1});

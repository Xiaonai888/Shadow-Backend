import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const IMPORT_ANCHOR="import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'";
const NEW_IMPORTS=`import { createContentBootstrap } from './src/services/adminAIContent/bootstrap.js'\nimport { createAdminAIContentRouter } from './src/routes/adminAIContent.routes.js'\n`;
const MOUNT_ANCHOR="app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)";
const NEW_MOUNT=`// Isolated AI Content Library: never invokes the existing Auto Post publisher.\nconst adminAIContentBootstrap = createContentBootstrap({ db: lifecycleSupabase })\napp.use('/api/admin/ai-content', createAdminAIContentRouter(() => adminAIContentBootstrap.getService()))\n`;
const START_ANCHOR='  void adminAutoPostBootstrap.start()';
const NEW_START=`  // No AI provider calls or retention timer on startup. Disabled by default.\n  void adminAIContentBootstrap.start().then(ready => {\n    if (process.env.ADMIN_AI_CONTENT_ENABLED === 'true' && !ready) console.error('ADMIN_AI_CONTENT_NOT_READY')\n  }).catch(() => console.error('ADMIN_AI_CONTENT_BOOT_FAILED'))\n`;
const CHANGE_ID='ADMIN_AI_CONTENT_HTTP_RUNTIME_20261230';
const CHANGE={
 changeId:CHANGE_ID, featureId:'ADMIN_AI_CONTENT', kind:'feature', appImpact:'review',
 summary:'Add isolated full-permission Admin-only /api/admin/ai-content category and draft library CRUD plus POST /generate (strict 3/admin/min, separate from 10 write/admin/min and 60 IP/min). Dynamic service resolver returns 503 while disabled/not ready; GPT also requires its own generation flag and durable budget reservation. All request success results retain {ok:true,...}, errors {ok:false,code}; no existing Auto Post routes or worker are changed. Direct Cloudflare uploads remain unconnected and image operations stay unavailable. Admin consumer integration and Shadow-App impact require review; API is additive. No changes to Reader/API behavior.',
 paths:['server.js','src/routes/adminAIContent.routes.js','scripts/applyAdminAIContentWiring.mjs','scripts/adminAIContentWiring.test.mjs','feature-sync/api-changes.json'],
 tests:'Local Node 22 combined 61/61 existing AI Content tests passed before wiring. Static wiring and installer tests executed locally; no real authenticated HTTP, Cloudflare, OpenAI provider, deployment, or production startup tests. Feature remains default OFF until controlled verification.'
};

function injectOnce(source,anchor,addition,marker){
 const occurrences=source.split(anchor).length-1;
 if(source.includes(marker)){
   if(occurrences!==1)throw Error('AIC_AMBIGUOUS_ANCHOR '+anchor);
   return source;
 }
 if(occurrences!==1)throw Error('AIC_MISSING_OR_DUPLICATE_ANCHOR '+anchor);
 return source.replace(anchor,addition+anchor);
}
export function patchServer(source){
 if(typeof source!=='string'||!source.includes('const adminAutoPostBootstrap = createAdminAutoPostBootstrap('))throw Error('AIC_SERVER_BASELINE_MISMATCH');
 let result=injectOnce(source,IMPORT_ANCHOR,NEW_IMPORTS,'createAdminAIContentRouter } from');
 result=injectOnce(result,MOUNT_ANCHOR,NEW_MOUNT,"app.use('/api/admin/ai-content'");
 result=injectOnce(result,START_ANCHOR,NEW_START,'void adminAIContentBootstrap.start()');
 return result;
}
export function patchLedger(source){
 let ledger;
 try{ledger=JSON.parse(source)}catch{throw Error('AIC_LEDGER_INVALID')}
 if(ledger?.schemaVersion!==1||ledger?.repository!=='Xiaonai888/Shadow-Backend'||!Array.isArray(ledger.changes))throw Error('AIC_LEDGER_BASELINE_MISMATCH');
 if(ledger.changes.some(c=>c?.changeId===CHANGE_ID))return source;
 ledger.changes.push(CHANGE);
 return JSON.stringify(ledger,null,2)+'\n';
}
async function main(){
 const root=resolve(process.cwd());
 const serverFile=resolve(root,'server.js'),ledgerFile=resolve(root,'feature-sync/api-changes.json');
 const [server,ledger]=await Promise.all([readFile(serverFile,'utf8'),readFile(ledgerFile,'utf8')]);
 const updatedServer=patchServer(server),updatedLedger=patchLedger(ledger);
 // Validate both changes before modifying either file; preserve source backup in git.
 if(updatedServer===server&&updatedLedger===ledger){console.log('AIC_WIRING_ALREADY_APPLIED');return}
 if(updatedServer!==server)await writeFile(serverFile,updatedServer,'utf8');
 if(updatedLedger!==ledger)await writeFile(ledgerFile,updatedLedger,'utf8');
 console.log('AIC_WIRING_APPLIED');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('AIC_WIRING_FAILED',e.message);process.exitCode=1});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {inspectInstalledServer,patchServer,patchLedger,verifyInstall,applyLedgerOnly} from './applyAiContentStage3Startup.mjs';
const bare=[
 "import { supabase as lifecycleSupabase } from './src/config/supabase.js'",
 "import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'",
 'const adminAutoPostBootstrap = createAdminAutoPostBootstrap({db:lifecycleSupabase})',
 "app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)",
 '  void adminAutoPostBootstrap.start()',
].join('\n');
// Whitespace and line-break snapshot from live GitHub main, Jan 2 2027.
const handEdited=bare.replace(
 "import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'",
 "import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'\n"+
 "import { createContentBootstrap } from './src/services/adminAIContent/bootstrap.js'\n"+
 "import { createAdminAIContentRouter } from './src/routes/adminAIContent.routes.js'\n"+
 "import { decryptSocialToken } from './src/services/socialMedia/tokenVault.service.js'")
 .replace("app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)",
 "app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)\n"+
 `// Shadow AI Content
const adminAIContentBootstrap = createContentBootstrap({
  db: lifecycleSupabase,
  decryptToken: decryptSocialToken,
})

app.use(
  '/api/admin/ai-content',
  createAdminAIContentRouter(
    () => adminAIContentBootstrap.getService()
  )
)`)
 .replace('  void adminAutoPostBootstrap.start()',
 `  void adminAutoPostBootstrap.start()

  // Shadow AI Content — default OFF
  void adminAIContentBootstrap.start()
    .then(ok => {
      if (
        process.env.ADMIN_AI_CONTENT_ENABLED === 'true' &&
        !ok
      ) {
        console.error('AIC_STARTUP_NOT_READY')
      }
    })
    .catch(() => {
      console.error('AIC_STARTUP_FAILED')
    })`);
const ledger=JSON.stringify({schemaVersion:1,repository:'Xiaonai888/Shadow-Backend',changes:[
  {changeId:'OLD_RECORD',featureId:'EXISTING',kind:'feature',appImpact:'none',summary:'old',paths:['old.js'],tests:'old'}
]},null,2)+'\n';
function fixture(server=handEdited,txt=ledger){
 const root=mkdtempSync(join(tmpdir(),'aic-final-wiring-'));
 mkdirSync(join(root,'feature-sync'));
 const serverFile=join(root,'server.js'),ledgerFile=join(root,'feature-sync/api-changes.json');
 writeFileSync(serverFile,server);writeFileSync(ledgerFile,txt);
 return {root,serverFile,ledgerFile,plan:{ready:true,files:{serverFile,ledgerFile},before:{server,ledger:txt},after:{server:patchServer(server),ledger:patchLedger(txt)},changed:{server:patchServer(server)!==server,ledger:patchLedger(txt)!==txt}}};
}
test('accepts actual GitHub main multiline hand-edit without touching server',()=>{
 assert.deepEqual(inspectInstalledServer(handEdited).missing,[]);
 assert.equal(patchServer(handEdited),handEdited);
});
test('accepts original compact installer output',()=>{
 const patched=patchServer(bare);
 assert.equal(inspectInstalledServer(patched).complete,true);
 assert.equal(patchServer(patched),patched);
});
test('rejects incomplete credential injection, never re-patches an existing mount',()=>{
 const broken=handEdited.replace('decryptToken: decryptSocialToken,','');
 assert.equal(inspectInstalledServer(broken).complete,false);
 assert.throws(()=>patchServer(broken),/AIC_PARTIAL_INSTALLATION_REVIEW_REQUIRED/);
});
test('rejects missing API route',()=>{
 const broken=handEdited.replace("  '/api/admin/ai-content',","  '/api/admin/wrong-path',");
 assert.throws(()=>patchServer(broken),/AIC_PARTIAL_INSTALLATION_REVIEW_REQUIRED/);
});
test('rejects duplicate bootstrap route',()=>{
 const broken=handEdited+"\napp.use('/api/admin/ai-content', createAdminAIContentRouter(() => adminAIContentBootstrap.getService()))";
 assert.equal(inspectInstalledServer(broken).complete,false);
 assert.throws(()=>patchServer(broken),/AIC_PARTIAL_INSTALLATION_REVIEW_REQUIRED/);
});
test('rejects missing existing Auto Post mount or startup',()=>{
 assert.throws(()=>patchServer(handEdited.replace("app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)",'')),/AIC_PARTIAL_INSTALLATION_REVIEW_REQUIRED/);
 assert.throws(()=>patchServer(handEdited.replace('  void adminAutoPostBootstrap.start()','')),/AIC_PARTIAL_INSTALLATION_REVIEW_REQUIRED/);
});
test('ledger-only updates ledger but preserves full manually edited server and old declarations',()=>{
 const f=fixture();try{
  assert.equal(f.plan.changed.server,false);
  assert.equal(f.plan.changed.ledger,true);
  assert.equal(applyLedgerOnly(f.plan).verified,true);
  assert.equal(readFileSync(f.serverFile,'utf8'),handEdited);
  const d=JSON.parse(readFileSync(f.ledgerFile,'utf8'));
  assert.equal(d.changes[0].changeId,'OLD_RECORD');
  assert.equal(d.changes.filter(x=>x.changeId==='SHADOW_AI_CONTENT_STAGE3_STARTUP_20270101').length,1);
  assert.equal(verifyInstall(f.plan).verified,true);
 }finally{rmSync(f.root,{recursive:true,force:true})}
});
test('ledger-only rejects partially installed server before writing',()=>{
 const f=fixture();
 const broken=handEdited.replace('decryptToken: decryptSocialToken,','');
 writeFileSync(f.serverFile,broken);
 f.plan.before.server=broken; f.plan.after.server=broken; f.plan.changed.server=false;
 try{assert.throws(()=>applyLedgerOnly(f.plan),/AIC_SERVER_MANUAL_EDIT_REQUIRED/);
     assert.equal(readFileSync(f.ledgerFile,'utf8'),ledger)}finally{rmSync(f.root,{recursive:true,force:true})}
});
test('ledger-only rejects stale server or stale ledger before writing',()=>{
 const f=fixture();try{
  writeFileSync(f.serverFile,handEdited+'\n// changed');
  assert.throws(()=>applyLedgerOnly(f.plan),/AIC_FILES_CHANGED_DURING_INSTALL/);
  assert.equal(readFileSync(f.ledgerFile,'utf8'),ledger);
 }finally{rmSync(f.root,{recursive:true,force:true})}
});
test('idempotent ledger-only run does not duplicate record',()=>{
 const f=fixture(handEdited,patchLedger(ledger));try{
  assert.equal(f.plan.changed.ledger,false);
  assert.equal(applyLedgerOnly(f.plan).verified,true);
  assert.equal(JSON.parse(readFileSync(f.ledgerFile,'utf8')).changes.length,2);
 }finally{rmSync(f.root,{recursive:true,force:true})}
});

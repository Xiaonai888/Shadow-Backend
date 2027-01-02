import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {patchServer,patchLedger,planInstall,applyInstall,verifyInstall} from './applyAiContentStage3Startup.mjs';

const server=`import { supabase as lifecycleSupabase } from './src/config/supabase.js'\nimport { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'\nconst adminAutoPostBootstrap = createAdminAutoPostBootstrap({db:lifecycleSupabase})\napp.use('/api/admin/auto-post', adminAutoPostBootstrap.router)\napp.listen(PORT, () => {\n  void adminAutoPostBootstrap.start()\n})\n`;
const ledger=JSON.stringify({schemaVersion:1,repository:'Xiaonai888/Shadow-Backend',changes:[{changeId:'PREVIOUS_UNRELATED',summary:'preserve me'}]},null,2)+'\n';
const fixture=()=>{
 const root=mkdtempSync(join(tmpdir(),'aic-final-'));
 const put=(name,content)=>{const path=join(root,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,content)};
 put('server.js',server);put('feature-sync/api-changes.json',ledger);
 put('src/services/adminAIContent/bootstrap.js',"export const bootstrap=true;\n");
 put('src/routes/adminAIContent.routes.js',"export const router=true;\n");
 put('src/services/socialMedia/tokenVault.service.js',"export const decryptSocialToken=()=>{};\n");
 return {root,put,close:()=>rmSync(root,{force:true,recursive:true})};
};

test('installer preserves legacy auto post while injecting one AI Content mount',()=>{
 const patched=patchServer(server);
 assert.ok(patched.includes("app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)"));
 assert.ok(patched.includes("app.use('/api/admin/ai-content', createAdminAIContentRouter(() => adminAIContentBootstrap.getService()))"));
 assert.ok(patched.includes('decryptToken:decryptSocialToken'));
 assert.equal(patchServer(patched),patched);
});

test('patchServer rejects partial installation rather than hiding it',()=>{
 assert.throws(()=>patchServer(server+"\napp.use('/api/admin/ai-content', broken)"),/AIC_PARTIAL_INSTALLATION/);
});

test('feature sync append never overwrites historical entries',()=>{
 const first=patchLedger(ledger),doc=JSON.parse(first);
 assert.deepEqual(doc.changes[0],{changeId:'PREVIOUS_UNRELATED',summary:'preserve me'});
 assert.equal(patchLedger(first),first);
 const historical={...doc,changes:[doc.changes[0],{...doc.changes[1],summary:'Existing record preserved'}]};
 const after=patchLedger(JSON.stringify(historical));
 assert.equal(JSON.parse(after).changes[1].summary,'Existing record preserved');
});

test('end-to-end local preflight apply verify is idempotent',()=>{
 const f=fixture();try{
  let plan=planInstall(f.root);assert.equal(plan.ready,true);
  assert.equal(plan.changed.server,true);
  assert.equal(plan.changed.ledger,true);
  applyInstall(plan);
  assert.equal(verifyInstall(plan).verified,true);
  plan=planInstall(f.root);
  assert.equal(plan.changed.server,false);
  assert.equal(plan.changed.ledger,false);
  applyInstall(plan);
  assert.deepEqual(JSON.parse(readFileSync(join(f.root,'feature-sync/api-changes.json'),'utf8')).changes[0],{changeId:'PREVIOUS_UNRELATED',summary:'preserve me'});
 }finally{f.close()}
});

test('missing import and missing server fail closed with no file writes',()=>{
 const f=fixture();try{
  f.put('src/services/adminAIContent/bootstrap.js',"import './missingDependency.js'\n");
  const p=planInstall(f.root);assert.equal(p.ready,false);
  assert.ok(p.missing.includes('src/services/adminAIContent/missingDependency.js'));
  assert.equal(readFileSync(join(f.root,'server.js'),'utf8'),server);
 }finally{f.close()}
});

test('changed server between planning and application is rejected',()=>{
 const f=fixture();try{
  const p=planInstall(f.root);
  f.put('server.js',server+'// concurrent update\n');
  assert.throws(()=>applyInstall(p),/AIC_FILES_CHANGED_DURING_INSTALL/);
 }finally{f.close()}
});

test('verification rejects unmodified baseline server',()=>{
 const f=fixture();try{
  const p=planInstall(f.root);
  assert.throws(()=>verifyInstall(p),/AIC_FINAL_WIRING_INVALID/);
 }finally{f.close()}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createContentBootstrap} from './bootstrap.js';
import {checkContentReadiness} from './readiness.js';
import {patchServer,patchLedger,missingLocalImports} from '../../../scripts/applyAiContentStage3Startup.mjs';

const stage2Env={ADMIN_AI_CONTENT_ENABLED:'true'};
const stage3Env={...stage2Env,ADMIN_AI_CONTENT_RESERVATION_WORKER_ENABLED:'true'};
const deferred=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve:v=>resolve(v)}};
const candidate=()=>({service:{id:'ok'},publishTick:async()=>({ok:true}),reservationTick:async()=>({ok:true}),autoGenerationTick:async()=>({ok:true}),tick:async()=>({archived:0})});
const ready=async()=>({ready:true});

test('master OFF fails closed: no readiness, no runtime, no worker',async()=>{
 let calls=0;
 const boot=createContentBootstrap({env:{},checkReadiness:()=>{calls++;throw Error('NO')},createRuntime:()=>{calls++;throw Error('NO')}});
 assert.equal(await boot.start(),false);
 assert.equal(boot.getService(),null);
 assert.deepEqual(await boot.publishTick(),{skipped:true});
 assert.equal(calls,0);
});

test('Stage 2 readiness stays sufficient when no Stage 3 workers are requested',async()=>{
 const called=[];
 const r=await checkContentReadiness({env:stage2Env,db:{rpc(name){called.push(name);return Promise.resolve({data:true})}}});
 assert.deepEqual(r,{ready:true});
 assert.deepEqual(called,['shadow_aic_readiness_v1']);
});

test('Stage 3 workers require both readiness RPCs',async()=>{
 const called=[];
 const r=await checkContentReadiness({env:stage3Env,db:{rpc(name){called.push(name);return Promise.resolve({data:name==='shadow_aic_readiness_v1'})}}});
 assert.equal(r.ready,false);
 assert.equal(r.code,'AIC_STAGE3_NOT_READY');
 assert.deepEqual(called,['shadow_aic_readiness_v1','shadow_aic_stage3_readiness_v1']);
});

test('Stage 3 readiness accepts service-role approval',async()=>{
 const r=await checkContentReadiness({env:stage3Env,db:{rpc(){return Promise.resolve({data:true})}}});
 assert.equal(r.ready,true);
});

test('missing DB or rejected RPC must not activate workers',async()=>{
 assert.equal((await checkContentReadiness({env:stage3Env,db:null})).ready,false);
 const r=await checkContentReadiness({env:stage3Env,db:{rpc:async()=>({error:{message:'denied'}})}});
 assert.equal(r.ready,false);
});

test('bootstrap only calls readiness on explicit start and coalesces concurrent start',async()=>{
 const d=deferred();let requests=0,created=0;
 const boot=createContentBootstrap({env:stage2Env,checkReadiness:()=>{requests++;return d.promise},createRuntime:()=>{created++;return candidate()}});
 assert.equal(requests,0);
 const a=boot.start(),b=boot.start();
 await Promise.resolve();
 assert.equal(requests,1);
 d.resolve({ready:true});
 assert.deepEqual(await Promise.all([a,b]),[true,true]);
 assert.equal(created,1);
 assert.equal(boot.isReady(),true);
 assert.equal(boot.getService().id,'ok');
});

test('stop during pending readiness prevents stale worker start',async()=>{
 const d=deferred();let created=0;
 const boot=createContentBootstrap({env:stage3Env,checkReadiness:()=>d.promise,createRuntime:()=>{created++;return candidate()}});
 const action=boot.start();
 boot.stop();
 d.resolve({ready:true});
 assert.equal(await action,false);
 assert.equal(created,0);
 assert.equal(boot.getService(),null);
});

test('worker lifecycle starts once, stops once and never starts without explicit flag',async()=>{
 let starts=0,stops=0;
 const boot=createContentBootstrap({env:stage3Env,checkReadiness:ready,createRuntime:candidate,createLifecycle:()=>({start(){starts++;return true},stop(){stops++}})});
 assert.equal(await boot.start(),true);
 assert.equal(await boot.start(),true);
 assert.equal(starts,1);
 boot.stop();boot.stop();
 assert.equal(stops,1);
 assert.equal(boot.isReady(),false);
});

test('publish worker refuses startup without injected decryptToken',async()=>{
 let made=0;
 const env={...stage2Env,ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED:'true'};
 const boot=createContentBootstrap({env,checkReadiness:ready,createRuntime:()=>{made++;return candidate()}});
 assert.equal(await boot.start(),false);
 assert.equal(made,0);
});

test('failed lifecycle never leaves a ready service',async()=>{
 const boot=createContentBootstrap({env:stage3Env,checkReadiness:ready,createRuntime:candidate,createLifecycle:()=>({start(){return false},stop(){}})});
 assert.equal(await boot.start(),false);
 assert.equal(boot.getService(),null);
});

test('master flag turning off hides service and disables delegated ticks',async()=>{
 const env={...stage2Env};
 const boot=createContentBootstrap({env,checkReadiness:ready,createRuntime:candidate});
 assert.equal(await boot.start(),true);
 env.ADMIN_AI_CONTENT_ENABLED='false';
 assert.equal(boot.getService(),null);
 assert.deepEqual(await boot.reservationTick(),{skipped:true});
});

const fixture=`import { supabase as lifecycleSupabase } from './src/config/supabase.js'\nimport { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'\nconst adminAutoPostBootstrap = createAdminAutoPostBootstrap({db:lifecycleSupabase})\napp.use('/api/admin/auto-post', adminAutoPostBootstrap.router)\napp.listen(PORT, () => {\n  void adminAutoPostBootstrap.start()\n})\n`;

test('installer adds isolated routes and startup without deleting legacy code',()=>{
 const patched=patchServer(fixture);
 assert.ok(patched.includes("app.use('/api/admin/auto-post', adminAutoPostBootstrap.router)"));
 assert.ok(patched.includes("app.use('/api/admin/ai-content'"));
 assert.ok(patched.includes('void adminAIContentBootstrap.start()'));
 assert.equal(patchServer(patched),patched);
 assert.equal((patched.match(/void adminAutoPostBootstrap\.start\(\)/g)||[]).length,1);
});

test('installer fails closed on partial installation or unexpected server baseline',()=>{
 assert.throws(()=>patchServer(fixture+"\napp.use('/api/admin/ai-content', noop)"),/AIC_PARTIAL_INSTALLATION/);
 assert.throws(()=>patchServer('unrelated backend'),/AIC_SERVER_BASELINE_MISMATCH/);
});

test('feature-sync append preserves history and is idempotent',()=>{
 const input=JSON.stringify({schemaVersion:1,repository:'Xiaonai888/Shadow-Backend',changes:[{changeId:'HISTORICAL',status:'unchanged'}]});
 const updated=patchLedger(input),rows=JSON.parse(updated).changes;
 assert.equal(rows.length,2);
 assert.deepEqual(rows[0],{changeId:'HISTORICAL',status:'unchanged'});
 assert.ok(rows[1].paths.includes('server.js'));
 assert.equal(patchLedger(updated),updated);
});

test('preflight detects recursively missing local imports',()=>{
 const root=mkdtempSync(join(tmpdir(),'shadow-aic-b10-'));
 try{
  mkdirSync(join(root,'src','services','adminAIContent'),{recursive:true});
  mkdirSync(join(root,'src','routes'),{recursive:true});
  writeFileSync(join(root,'src','services','adminAIContent','bootstrap.js'),"import './not-installed.js';\n");
  writeFileSync(join(root,'src','routes','adminAIContent.routes.js'),"export const unused=true;\n");
  assert.deepEqual(missingLocalImports(root),['src/services/adminAIContent/not-installed.js']);
 }finally{rmSync(root,{recursive:true,force:true})}
});


test('installer reuses existing Meta token vault without creating new secrets',()=>{
 const patched=patchServer(fixture);
 assert.ok(patched.includes("import { decryptSocialToken } from './src/services/socialMedia/tokenVault.service.js'"));
 assert.ok(patched.includes('createContentBootstrap({db:lifecycleSupabase,decryptToken:decryptSocialToken})'));
 assert.equal((patched.match(/decryptSocialToken/g)||[]).length,2);
 assert.equal(patchServer(patched),patched);
});

test('installer rejects old partial startup missing token vault wire',()=>{
 const patched=patchServer(fixture).replace(',decryptToken:decryptSocialToken','');
 assert.throws(()=>patchServer(patched),/AIC_PARTIAL_INSTALLATION/);
});

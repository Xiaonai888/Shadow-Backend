import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {finalIntegrationStatus,readEvidenceFile} from './finalIntegrationStatusCli.mjs';
import {REQUIRED_CHECKS} from './demoOfflineReleaseGate.mjs';

const cli=fileURLToPath(new URL('./finalIntegrationStatusCli.mjs',import.meta.url));
const isolatedEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([key])=>
 !key.startsWith('SHADOW_BINANCE_')&&!key.startsWith('BINANCE_DEMO_')));
const yes=keys=>Object.fromEntries(keys.map(key=>[key,true]));

test('direct CLI without evidence gives pending report and exits normally',()=>{
 const p=spawnSync(process.execPath,[cli],{env:isolatedEnv(),encoding:'utf8',timeout:5000});
 assert.ifError(p.error);assert.equal(p.status,0);assert.equal(p.stderr,'');
 const r=JSON.parse(p.stdout);
 assert.equal(r.status,'OFFLINE_EVIDENCE_PENDING');
 assert.equal(r.executionAllowed,false);
});
test('CLI ignores evidence-supplied env, flags and execution authorization',()=>{
 const dir=mkdtempSync(join(tmpdir(),'binance-final-'));
 try{
  const file=join(dir,'evidence.json');
  writeFileSync(file,JSON.stringify({
   env:{SHADOW_BINANCE_WORKER_ENABLED:'false'},
   executionAllowed:true,
   offlineEvidence:yes(REQUIRED_CHECKS),
   stagingEvidence:{ownerLogin:true},
   testnetEvidence:{publicMarketData:true}
  }));
  const p=spawnSync(process.execPath,[cli,file],{
   env:{...isolatedEnv(),SHADOW_BINANCE_WORKER_ENABLED:'true'},encoding:'utf8',timeout:5000
  });
  assert.ifError(p.error);assert.equal(p.status,0);
  const r=JSON.parse(p.stdout);
  assert.equal(r.status,'UNSAFE_RUNTIME_BLOCKED');
  assert.equal(r.executionAllowed,false);
  assert.equal(r.productionReady,false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('invalid JSON, extra arguments and oversized input fail without data disclosure',()=>{
 const dir=mkdtempSync(join(tmpdir(),'binance-final-'));
 try{
  const file=join(dir,'bad.json');writeFileSync(file,'{private_password:');
  assert.throws(()=>readEvidenceFile(file),/INVALID_EVIDENCE_FILE/);
  assert.throws(()=>finalIntegrationStatus({args:['a','b'],env:{}}),/INVALID_ARGUMENTS/);
  const p=spawnSync(process.execPath,[cli,file],{env:isolatedEnv(),encoding:'utf8',timeout:5000});
  assert.equal(p.status,1);
  assert.match(p.stderr,/FINAL_INTEGRATION_EVIDENCE_INVALID/);
  assert.doesNotMatch(p.stderr,/private_password/);
  writeFileSync(file,'x'.repeat(65537));
  assert.throws(()=>readEvidenceFile(file),/INVALID_EVIDENCE_FILE/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const main=fileURLToPath(new URL('./demoDatabaseWorkerMain.mjs',import.meta.url));
test('actual CLI exits without credentials when disabled',()=>{
 const r=spawnSync(process.execPath,[main],{env:{},encoding:'utf8',timeout:5000});
 assert.ifError(r.error);assert.equal(r.status,0);assert.equal(r.stderr,'');
});
test('actual CLI fails closed on invalid enabled configuration',()=>{
 const env=Object.fromEntries(['WORKER','DEMO','SCHEDULE','PROCESS_OWNER'].map(k=>['SHADOW_BINANCE_'+k+'_ENABLED','true']));
 const r=spawnSync(process.execPath,[main],{env,encoding:'utf8',timeout:5000});
 assert.ifError(r.error);assert.equal(r.status,1);assert.match(r.stderr,/DEMO_WORKER_START_FAILED/);
});

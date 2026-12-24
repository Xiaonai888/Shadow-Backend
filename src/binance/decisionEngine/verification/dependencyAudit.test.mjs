import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditDecisionDependencies} from './dependencyAudit.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
test('all checked-in decision modules have resolvable internal imports',async()=>{
 const result=await auditDecisionDependencies(root);
 assert.equal(result.ok,true,result.problems.join('\n'));
 assert.ok(result.files>=24,'Batch 94 production module count unexpectedly decreased');
 assert.ok(result.graph['core/decisionPipeline.mjs']?.includes('risk/riskEngine.mjs'));
 assert.ok(result.graph['core/decisionPipeline.mjs']?.includes('strategies/signalEngine.mjs'));
});
test('audit detects missing paths and traversal without importing code',async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'shadow-dependency-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await mkdir(path.join(dir,'core'));await writeFile(path.join(dir,'core','a.mjs'),"import '../missing.mjs';\nimport '../../outside.mjs';\n");
 const audit=await auditDecisionDependencies(dir);assert.equal(audit.ok,false);assert.equal(audit.problems.length,2);
});
async function fixture(t){const dir=await mkdtemp(path.join(tmpdir(),'shadow-audit-'));t.after(()=>rm(dir,{recursive:true,force:true}));const parent=path.join(dir,'binance'),base=path.join(parent,'decisionEngine');await mkdir(path.join(base,'runtime'),{recursive:true});return {parent,base,put:(name,content)=>writeFile(path.join(base,'runtime',name),content)};}
test('approved shared import and crypto resolve without executing code',async t=>{
 const f=await fixture(t);await writeFile(path.join(f.parent,'orderIntent.mjs'),"throw Error('must not execute');");await f.put('protectedDemoReservation.mjs',"import '../../orderIntent.mjs';");await f.put('decisionIdentity.mjs',"import {createHash} from 'node:crypto';");assert.equal((await auditDecisionDependencies(f.base)).ok,true);
});
test('missing approved target, unauthorized importer and builtin are rejected',async t=>{
 const f=await fixture(t);await f.put('protectedDemoReservation.mjs',"import '../../orderIntent.mjs';");await f.put('other.mjs',"import '../../orderIntent.mjs';\nimport 'node:child_process';");assert.equal((await auditDecisionDependencies(f.base)).problems.length,3);await writeFile(path.join(f.parent,'orderIntent.mjs'),'');assert.equal((await auditDecisionDependencies(f.base)).problems.length,2);
});
test('approved shared path cannot be a symlink',async t=>{
 const f=await fixture(t);await writeFile(path.join(f.parent,'other.mjs'),'');await symlink('other.mjs',path.join(f.parent,'orderIntent.mjs'));await f.put('protectedDemoReservation.mjs',"import '../../orderIntent.mjs';");assert.equal((await auditDecisionDependencies(f.base)).ok,false);
});

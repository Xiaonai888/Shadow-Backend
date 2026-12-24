import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditDecisionDependencies} from './dependencyAudit.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));

test('all checked-in decision modules have resolvable internal imports', async () => {
  const result = await auditDecisionDependencies(root);
  assert.equal(result.ok, true, result.problems.join('\n'));
  assert.ok(result.files >= 24, 'Batch 94 production module count unexpectedly decreased');
  assert.ok(result.graph['core/decisionPipeline.mjs']?.includes('risk/riskEngine.mjs'));
  assert.ok(result.graph['core/decisionPipeline.mjs']?.includes('strategies/signalEngine.mjs'));
});

test('audit detects missing paths and traversal without importing code', async t => {
  const dir=await mkdtemp(path.join(tmpdir(),'shadow-dependency-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(path.join(dir,'core'));
  await writeFile(path.join(dir,'core','a.mjs'),"import '../missing.mjs';\nimport '../../outside.mjs';\n");
  const audit=await auditDecisionDependencies(dir);
  assert.equal(audit.ok,false);
  assert.equal(audit.problems.length,2);
});

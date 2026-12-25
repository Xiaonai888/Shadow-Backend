import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const filenames=[
  'demoProtectionHostBridge.mjs','demoProtectionHostAssembly.mjs',
  'demoProtectionHostConfig.mjs','demoProtectionHostLifecycle.mjs',
  'demoProtectionHostComposition.mjs','demoProtectionPreviewAction.mjs',
  'demoProtectionPreviewMount.mjs','demoProtectionServerWiring.mjs',
  'demoProtectionUnifiedRuntime.mjs','demoProtectionUnifiedAssembly.mjs',
  'demoProtectionMonitor.mjs','demoTrailingPreview.mjs',
];
const read=name=>readFileSync(new URL(`./${name}`,import.meta.url),'utf8');

test('preview host code contains no scheduler or exchange order calls',()=>{
  for(const filename of filenames){
    const source=read(filename);
    assert.doesNotMatch(source,/\bsetInterval\s*\(|\bsetTimeout\s*\(|\bsubmitOrder\s*\(|\bplaceOrder\s*\(|\bfetch\s*\(\s*['"`]https?:\/\/[^'"`]*\/api\/v3\/order/,filename);
  }
});

test('HTTP action and host bridge return only non-execution responses',()=>{
  for(const filename of ['demoProtectionPreviewAction.mjs','demoProtectionHostBridge.mjs','demoProtectionHostLifecycle.mjs']){
    assert.match(read(filename),/executionAllowed:false/,filename);
  }
});

test('route adapter retains rate limiter and permission gate in mounted path',()=>{
  const source=read('demoProtectionPreviewMount.mjs');
  assert.match(source,/router\.post\('\/runtime\/protection\/preview',limiter,gate,/);
  assert.match(source,/Cache-Control/);
});

test('server protection preview demands independent preview and demo toggles',()=>{
  const source=read('demoProtectionServerWiring.mjs');
  assert.match(source,/SHADOW_BINANCE_DEMO_ENABLED==='true'&&env\.BINANCE_DEMO_PROTECTION_PREVIEW==='true'/);
  assert.match(source,/PROTECTION_ALREADY_MOUNTED/);
});

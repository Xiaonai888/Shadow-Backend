import test from 'node:test';
import assert from 'node:assert/strict';
import {patchServer,patchLedger} from './applyAdminAIContentWiring.mjs';
const server=`import { createAdminAutoPostBootstrap } from './src/services/adminAutoPost/bootstrap.service.js'\nconst adminAutoPostBootstrap = createAdminAutoPostBootstrap({})\napp.use('/api/admin/auto-post', adminAutoPostBootstrap.router)\napp.listen(3000,()=>{\n  void adminAutoPostBootstrap.start()\n})\n`;
test('insert explicit guarded route and startup without altering existing auto-post',()=>{
 const result=patchServer(server);
 assert.match(result,/createAdminAIContentRouter\(\(\) => adminAIContentBootstrap.getService\(\)\)/);
 assert.match(result,/\/api\/admin\/auto-post/);
 assert.match(result,/adminAIContentBootstrap\.start\(\)/);
 assert.equal(patchServer(result),result);
});
test('fail closed when server baseline changes',()=>assert.throws(()=>patchServer(server.replace('adminAutoPostBootstrap.router','another.router')),/AIC_MISSING_OR_DUPLICATE_ANCHOR/));
test('append ledger without losing history',()=>{
 const input=JSON.stringify({schemaVersion:1,repository:'Xiaonai888/Shadow-Backend',changes:[{changeId:'PAST'}]});
 const result=patchLedger(input);assert.equal(JSON.parse(result).changes.length,2);assert.equal(JSON.parse(result).changes[0].changeId,'PAST');assert.equal(patchLedger(result),result);
});
test('reject ledger schema mismatch',()=>assert.throws(()=>patchLedger('{}'),/BASELINE_MISMATCH/));

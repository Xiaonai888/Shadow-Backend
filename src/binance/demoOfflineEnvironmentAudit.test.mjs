import test from 'node:test';
import assert from 'node:assert/strict';
import {auditOfflineEnvironment} from './demoOfflineEnvironmentAudit.mjs';
test('unset flags accepted',()=>assert.equal(auditOfflineEnvironment({}).status,'DISABLED'));
test('enabled or malformed flags blocked',()=>{for(const v of ['true','TRUE','0',true,''])assert.equal(auditOfflineEnvironment({SHADOW_BINANCE_WORKER_ENABLED:v}).status,'BLOCKED');});
test('secret values not returned',()=>{const r=auditOfflineEnvironment({SHADOW_BINANCE_WORKER_SECRET:'private',SHADOW_BINANCE_RECOVERY_ENABLED:'true'});assert.deepEqual(r.unsafe,['SHADOW_BINANCE_RECOVERY_ENABLED']);assert.ok(!JSON.stringify(r).includes('private'));assert.equal(r.executionAllowed,false);});

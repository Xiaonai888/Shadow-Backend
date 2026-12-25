import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyMarketHttp} from './marketProbeStatus.mjs';
test('classifies blocked, limited and unavailable without claiming market validity',()=>{
 for(const [code,status] of [[451,'ACCESS_BLOCKED'],[403,'ACCESS_BLOCKED'],[429,'RATE_LIMITED'],[418,'RATE_LIMITED'],[503,'UPSTREAM_UNAVAILABLE'],[200,'HTTP_OK'],[404,'HTTP_REJECTED']])assert.equal(classifyMarketHttp(code),status);
});

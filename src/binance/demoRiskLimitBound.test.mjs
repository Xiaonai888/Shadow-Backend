import test from 'node:test';import assert from 'node:assert/strict';import {limitBuyBound} from './demoRiskLimitBound.mjs';
test('exact bound',()=>assert.equal(limitBuyBound({quantity:'2',limitPrice:'3'}),'6.0000000000000000'));
test('rounds up',()=>assert.equal(limitBuyBound({quantity:'0.0000000000000001',limitPrice:'0.1'}),'0.0000000000000001'));
for(const quantity of ['0','-1','1e2',1])test('reject '+quantity,()=>assert.throws(()=>limitBuyBound({quantity,limitPrice:'3'})));

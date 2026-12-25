import test from 'node:test';import assert from 'node:assert/strict';import {reviewLimitBudget} from './demoRiskLimitBudget.mjs';
const input={quantity:'2',limitPrice:'3',feeReserve:'1',existingExposure:'2',maxOrder:'7',maxPortfolio:'9'};
test('boundary',()=>assert.deepEqual(reviewLimitBudget(input),{withinBudget:true,orderQuote:'7.0000000000000000',executionAllowed:false}));
test('fee included',()=>assert.equal(reviewLimitBudget({...input,maxOrder:'6'}).withinBudget,false));
test('portfolio included',()=>assert.equal(reviewLimitBudget({...input,maxPortfolio:'8'}).withinBudget,false));
test('missing fee denies',()=>assert.equal(reviewLimitBudget({...input,feeReserve:undefined}).withinBudget,false));

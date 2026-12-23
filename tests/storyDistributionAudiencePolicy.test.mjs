import test from 'node:test';
import assert from 'node:assert/strict';
import {assessAudience} from '../src/services/storyDistributionAudiencePolicy.service.js';
const baseline={complete:true,audience:'km:novel',uniqueImpressions:1000,uniqueQualifiedReads:200};
test('reject incomplete and mismatched cohorts',()=>{assert.equal(assessAudience({...baseline,complete:false},baseline),null);assert.equal(assessAudience({...baseline,audience:'en:novel'},baseline),null)});
test('reject insufficient sample',()=>assert.equal(assessAudience({...baseline,uniqueImpressions:20,uniqueQualifiedReads:0},baseline),null));
test('strong outcomes only',()=>{assert.equal(assessAudience({...baseline,uniqueQualifiedReads:400},baseline),'good');assert.equal(assessAudience({...baseline,uniqueQualifiedReads:20},baseline),'poor');assert.equal(assessAudience(baseline,baseline),null)});

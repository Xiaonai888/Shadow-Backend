import test from 'node:test';import assert from 'node:assert/strict';
import {periodDays,summarizeDays} from './reportPeriods.js';import {diagnoseGrowth} from './growthDiagnosis.js';import {exportGrowthReport} from './growthReportExport.js';
test('periods bounded',()=>{assert.equal(periodDays('monthly'),30);assert.throws(()=>periodDays('toString'))});
test('missing days never zero',()=>assert.equal(summarizeDays([],7).active_readers.mean,null));
test('observed zero preserved',()=>assert.equal(summarizeDays([{date:'2026-12-01',reader_metrics:{active_readers:0}}],1).active_readers.mean,0));
test('duplicates rejected',()=>assert.throws(()=>summarizeDays([{date:'a'},{date:'a'}],2)));
test('decline signal not cause',()=>{const d=diagnoseGrowth({active_readers:{mean:60}},{active_readers:{mean:100}});assert.equal(d.issues[0].priority,'high');assert.equal(d.issues[0].cause,null)});
test('small baseline unavailable',()=>assert.equal(diagnoseGrowth({active_readers:{mean:0}},{active_readers:{mean:2}}).issues.length,0));
test('export excludes extras',()=>{const current=summarizeDays([],1);assert.ok(!exportGrowthReport({current,previous:current,diagnosis:{issues:[],unavailable:[]},user_id:'private'}).includes('private'))});

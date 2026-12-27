import test from 'node:test';import assert from 'node:assert/strict';
import {buildGrowthTrend} from './growthTrend.js';import {createGrowthReportService} from './growthReport.service.js';import {exportGrowthReport} from './growthReportExport.js';
const row={date:'2026-12-25',coverage:'observed_history',reader_metrics:{active_readers:0,user_id:'secret'}};
test('missing days distinct from zero',()=>{const t=buildGrowthTrend([row],row.date,7);assert.equal(t.length,7);assert.equal(t[0].active_readers,null);assert.equal(t[6].active_readers,0);assert.equal(t[0].coverage,'missing')});
test('duplicate rejected',()=>assert.throws(()=>buildGrowthTrend([row,row],row.date,7)));
test('bounded range',()=>assert.throws(()=>buildGrowthTrend([],row.date,91)));
test('report and export reuse one read',async()=>{let calls=0;const service=createGrowthReportService({clock:()=>Date.parse('2026-12-26T08:00:00Z'),snapshots:{list:async()=>{calls++;return {snapshots:[row]}}}});const r=await service.report('weekly',row.date);assert.equal(calls,1);assert.equal(r.evidence.observed_days,1);assert.equal(r.status,'partial');const e=exportGrowthReport(r);assert.equal(JSON.parse(e).trend.length,7);assert.ok(!e.includes('secret'))});

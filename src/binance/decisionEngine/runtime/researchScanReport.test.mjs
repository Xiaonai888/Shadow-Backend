import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeResearchScan } from './researchScanReport.mjs';
const symbols = ['BTCUSDT', 'ETHUSDT'];
const item = (symbol, status = 'WAIT') => ({ symbol, status, researchOnly: true, executionAllowed: false });
const source = (items, extra = {}) => ({ status: 'SCAN_COMPLETE', scanned: items.length, items, researchOnly: true, executionAllowed: false, ...extra });
test('bounds report to 10 while preserving 20 scanned and denies execution', () => {
  const set = Array.from({ length: 20 }, (_, i) => `SYM${i}USDT`);
  const report = summarizeResearchScan({ symbols: set, scan: source(set.map(s => item(s))) });
  assert.equal(report.status, 'RESEARCH_REPORT_READY');
  assert.equal(report.scanned, 20);
  assert.equal(report.returned, 10);
  assert.equal(report.omitted, 10);
  assert.equal(report.items.length, 10);
  assert.equal(report.executionAllowed, false);
  assert.ok(Object.isFrozen(report.items));
});
test('passes through known blocked states, denies untrusted authority', () => {
  assert.equal(summarizeResearchScan({ symbols, scan: { status: 'THROTTLED', researchOnly: true, executionAllowed: false } }).status, 'THROTTLED');
  assert.equal(summarizeResearchScan({ symbols, scan: { status: 'THROTTLED', researchOnly: true, executionAllowed: true } }).status, 'INVALID_SCAN_RESULT');
  assert.equal(summarizeResearchScan({ symbols, scan: source([item('BTCUSDT')], { executionAllowed: true }) }).status, 'INVALID_SCAN_RESULT');
});
test('rejects mismatched symbol, extra rows, forged candidate and inconsistent counts', () => {
  assert.equal(summarizeResearchScan({ symbols, scan: source([item('XRPUSDT')]) }).status, 'INVALID_SCAN_RESULT');
  assert.equal(summarizeResearchScan({ symbols, scan: source([item('BTCUSDT'), item('ETHUSDT'), item('XRPUSDT')]) }).status, 'INVALID_SCAN_RESULT');
  assert.equal(summarizeResearchScan({ symbols, scan: source([item('BTCUSDT')], { scanned: 2 }) }).status, 'INVALID_SCAN_RESULT');
  assert.equal(summarizeResearchScan({ symbols, scan: source([{ ...item('BTCUSDT', 'RESEARCH_CANDIDATE'), interval: '5m' }]) }).status, 'INVALID_SCAN_RESULT');
});
test('rejects duplicate scope and multiple rows after STOPPED', () => {
  assert.equal(summarizeResearchScan({ symbols: ['BTCUSDT', 'BTCUSDT'], scan: source([item('BTCUSDT')]) }).status, 'INVALID_REPORT_SCOPE');
  assert.equal(summarizeResearchScan({ symbols, scan: source([item('BTCUSDT', 'STOPPED'), item('ETHUSDT')]) }).status, 'INVALID_SCAN_RESULT');
});
test('valid candidate reduced to research-only summary, never order fields', () => {
  const candidate = { ...item('BTCUSDT', 'RESEARCH_CANDIDATE'), candleCloseMs: 1800000000000, interval: '5m', secret: 'hidden', quantity: '999' };
  const result = summarizeResearchScan({ symbols, scan: source([candidate]) });
  assert.deepEqual(result.items[0], { symbol: 'BTCUSDT', status: 'RESEARCH_CANDIDATE', reason: 'RESEARCH_ONLY', researchOnly: true, executionAllowed: false });
});

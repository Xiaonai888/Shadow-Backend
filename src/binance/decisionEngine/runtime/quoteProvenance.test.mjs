import test from 'node:test';
import assert from 'node:assert/strict';
import { assessExchangeQuote } from './quoteProvenance.mjs';
const nowMs = 1_800_000_000_000;
const quote = { symbol: 'BTCUSDT', bid: '10.01', ask: '10.02',
  quoteSource: 'TESTNET_EXCHANGE_EVENT', quoteTimestampBasis: 'EXCHANGE_EVENT',
  exchangeEventVerified: true, eventMs: nowMs - 20 };
const run = q => assessExchangeQuote({ quote: q, symbol: 'BTCUSDT', nowMs });
test('fresh attributed exchange event remains non-authorizing', () => {
  assert.deepEqual(run(quote), { status: 'EXCHANGE_EVENT_FRESHNESS_CONFIRMED',
    exchangeEventVerified: true, ageMs: 20, symbol: 'BTCUSDT', executionAllowed: false });
});
test('REST bookTicker receipt is never exchange event time', () => {
  const q = {...quote, quoteSource:'TESTNET_BOOK_TICKER', quoteTimestampBasis:'SERVER_RECEIVE', at:nowMs, eventMs:nowMs};
  assert.equal(run(q).status, 'SERVER_RECEIPT_NOT_EXCHANGE_EVENT');
});
test('local timestamp cannot be silently relabeled', () => {
  assert.equal(run({...quote,quoteTimestampBasis:'SERVER_RECEIVE'}).exchangeEventVerified,false);
});
test('no unverified timestamp is accepted', () => {
  assert.equal(run({...quote,exchangeEventVerified:false}).status,'UNVERIFIED_EXCHANGE_EVENT');
});
test('stale event is blocked', () => {
  assert.equal(run({...quote,eventMs:nowMs-2000}).status,'STALE_EXCHANGE_EVENT');
});
test('future event is blocked', () => {
  assert.equal(run({...quote,eventMs:nowMs+1}).status,'EXCHANGE_TIME_IN_FUTURE');
});
test('crossed market blocked', () => {
  assert.equal(run({...quote,bid:'12.5',ask:'10'}).status,'INVALID_SPREAD');
});
test('foreign symbol blocked', () => {
  assert.equal(run({...quote,symbol:'ETHUSDT'}).status,'INVALID_SCOPE');
});
test('non-numeric price blocked', () => {
  assert.equal(run({...quote,ask:'Infinity'}).status,'INVALID_PRICE');
});
test('request clock policy must be bounded', () => {
  assert.equal(assessExchangeQuote({quote,symbol:'BTCUSDT',nowMs,maxAgeMs:300000}).status,'INVALID_CLOCK_POLICY');
});

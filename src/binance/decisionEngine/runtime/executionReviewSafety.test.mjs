import test from 'node:test';
import assert from 'node:assert/strict';
import { orderIntent } from '../../orderIntent.mjs';
import { assessExchangeQuote } from './quoteProvenance.mjs';
import { assessIndependentExecutionReview } from './independentExecutionReview.mjs';
const nowMs=1_800_000_000_000;
const intent=orderIntent({accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',decisionId:'cross-check',symbol:'BTCUSDT',side:'SELL',quantity:'0.2'});
const review={source:'BACKEND_INDEPENDENT_REVIEW',verified:true,accountId:intent.accountId,orderId:intent.id,symbol:intent.symbol,side:intent.side,reviewedAt:nowMs-100,reservationVerified:true,positionRevisionVerified:true,riskVerified:true,recoveryClear:true};
const controls={mode:'SPOT_DEMO',manualStop:false,pendingOrder:false,accountSwitchPending:false,entriesPaused:false};
test('protective sell with fully scoped evidence remains non-executable',()=>{
  const quote={symbol:'BTCUSDT',bid:'100',ask:'101',quoteSource:'TESTNET_EXCHANGE_EVENT',quoteTimestampBasis:'EXCHANGE_EVENT',exchangeEventVerified:true,eventMs:nowMs-50};
  const r=assessIndependentExecutionReview({intent,review,quote,controls,protection:{kind:'EXIT_TRIGGER'},nowMs});
  assert.equal(r.reviewed,true);assert.equal(r.executionAllowed,false);
});
test('REST quote, even recent, cannot become execution permission',()=>{
  const quote={symbol:'BTCUSDT',bid:'100',ask:'101',quoteSource:'TESTNET_BOOK_TICKER',quoteTimestampBasis:'SERVER_RECEIVE',quoteRequestedAt:nowMs-5,quoteReceivedAt:nowMs,at:nowMs,eventMs:nowMs,exchangeEventVerified:true};
  assert.equal(assessExchangeQuote({quote,symbol:intent.symbol,nowMs}).exchangeEventVerified,false);
  const r=assessIndependentExecutionReview({intent,review,quote,controls,protection:{kind:'EXIT_TRIGGER'},nowMs});
  assert.equal(r.executionAllowed,false);
});
test('research-only exit preview never acts as authorization',()=>{
  const quote={symbol:'BTCUSDT',bid:'100',ask:'101',quoteSource:'TESTNET_EXCHANGE_EVENT',quoteTimestampBasis:'EXCHANGE_EVENT',exchangeEventVerified:true,eventMs:nowMs-50};
  assert.equal(assessIndependentExecutionReview({intent,review,quote,controls,protection:{kind:'EXIT_TRIGGER',researchOnly:true},nowMs}).reviewed,false);
});

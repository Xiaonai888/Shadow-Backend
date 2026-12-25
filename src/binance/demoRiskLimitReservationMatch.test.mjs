import test from 'node:test';import assert from 'node:assert/strict';import {matchLimitReservation as match} from './demoRiskLimitReservationMatch.mjs';
const d={status:'DRAFT_ONLY',executionAllowed:false,accountId:'a',id:'b',symbol:'BTCUSDT',side:'BUY',type:'LIMIT',quantity:'2',price:'10',reservedQuote:'21'};
const r={state:'RESERVED',account_id:'a',id:'b',symbol:'BTCUSDT',side:'BUY',order_type:'LIMIT',quantity:'2.0',limit_price:'10.0',reserved_quote:'21.0'};
test('matching evidence never authorizes',()=>assert.deepEqual(match(d,r),{status:'MATCH_ONLY',executionAllowed:false}));
for(const [key,value] of Object.entries({account_id:'other',id:'other',order_type:'MARKET',limit_price:'11',reserved_quote:'20',state:'UNKNOWN'}))test(key,()=>assert.equal(match(d,{...r,[key]:value}).status,'RECONCILIATION_REQUIRED'));

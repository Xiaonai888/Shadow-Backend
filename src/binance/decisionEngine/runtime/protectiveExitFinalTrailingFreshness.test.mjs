import test from 'node:test';import assert from 'node:assert/strict';
import {createDemoTrailingPreview} from '../../demoTrailingPreview.mjs';
const scope={accountId:'11111111-1111-4111-8111-111111111111',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
const state={...scope,status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:false,at:1000,stopPrice:'90',takeProfitPrice:'130'};
const quote={symbol:scope.symbol,quoteSource:'TESTNET_BOOK_TICKER',quoteTimestampBasis:'SERVER_RECEIVE',quoteRequestedAt:1000,quoteReceivedAt:1000,at:1000,bid:'100',ask:'101'};
test('slow peak persistence cannot publish stale signal',async()=>{let now=1000;const p=createDemoTrailingPreview({reader:{read:async()=>state},store:{record:async()=>{now=3001;return '110';}},quoteFor:async()=>quote,clock:()=>now,enabled:()=>true,trailingBps:500});assert.equal((await p.inspect(scope)).status,'QUOTE_BLOCKED');});
test('foreign snapshot never records peak',async()=>{let writes=0;const p=createDemoTrailingPreview({reader:{read:async()=>({...state,accountId:'other'})},store:{record:async()=>{writes++;return '110';}},quoteFor:async()=>quote,clock:()=>1000,enabled:()=>true,trailingBps:500});assert.equal((await p.inspect(scope)).status,'BLOCKED');assert.equal(writes,0);});

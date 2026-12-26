import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeStagingTimeoutDraft,classifyStagingTimeoutRow} from './demoStagingTimeoutMatch.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id='shd_'+'b'.repeat(32);
const draft={accountId,id,status:'DRAFT_ONLY',executionAllowed:false,symbol:'BTCUSDT',
 side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'0.1234567890123456',
 price:'10',reservedQuote:'2',stopPrice:'9',targetPrice:'12'};
const d=normalizeStagingTimeoutDraft(draft,accountId);
const row={account_id:accountId,id,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',order_type:'LIMIT',
 quantity:'0.123456789012345600',limit_price:'10.0000000000000000',reserved_quote:'2.0000000000000000',
 protection_id:id,protection_account_id:accountId,protection_symbol:'BTCUSDT',
 entry_price:'10.000000000000000000',stop_price:'9.000000000000000000',target_price:'12.000000000000000000'};
const check=(r,status)=>assert.deepEqual(classifyStagingTimeoutRow(d,r),
 {status,executionAllowed:false,retryAllowed:false,releaseAllowed:false,exchangeExecutionVerified:false});
test('database numeric padding preserves exact 18-decimal comparison',()=>check(row,'RESERVATION_AND_PROTECTION_MATCHED'));
test('unknown and reconciled are distinct read-only statuses',()=>{
 check({...row,state:'UNKNOWN'},'UNKNOWN_RECORD_HELD');check({...row,state:'RECONCILED'},'RECONCILED_RECORD_ONLY');
});
test('absent row is not permission to retry',()=>check(null,'ABSENT_NOT_PROVEN'));
test('reservation scope, state, price and one atomic unit drift deny',()=>{
 for(const patch of [{id:'other'},{account_id:'other'},{symbol:'ETHUSDT'},{side:'SELL'},
 {order_type:'MARKET'},{state:'OPEN'},{quantity:'0.123456789012345601'},
 {limit_price:'11'},{reserved_quote:'1.999999999999999999'}])check({...row,...patch},'RESERVATION_MISMATCH');
});
test('protective draft missing, changed account or changed prices deny',()=>{
 for(const patch of [{protection_id:null},{protection_account_id:'other'},{protection_symbol:'ETHUSDT'},
 {entry_price:'10.000000000000000001'},{stop_price:'8'},{target_price:'13'}])
 check({...row,...patch},'PROTECTION_MISMATCH');
});
test('nonstring database decimals rejected',()=>check({...row,quantity:0.123},'READBACK_INVALID'));
test('unsafe, over-budget or wrongly scoped originals rejected before read',()=>{
 for(const patch of [{executionAllowed:true},{type:'MARKET'},{timeInForce:'IOC'},
 {quantity:'0'},{reservedQuote:'1'},{stopPrice:'10'},{targetPrice:'9'},
 {accountId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'}])
 assert.throws(()=>normalizeStagingTimeoutDraft({...draft,...patch},accountId));
});

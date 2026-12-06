import test from 'node:test'
import assert from 'node:assert/strict'
import {quoteSellerPdfCentCompatible as quote} from '../services/sellerPdfAccountingPolicy.service.js'
const base = {originalUsd:'5.00',paidUsd:'5.00',authorUsd:'4.50',platformUsd:'0.50'}
test('10 percent from paid price, platform unchanged',()=>assert.deepEqual(quote(base),{eligible:true,commissionUsd:'0.50',authorNetUsd:'4.00',platformUsd:'0.50'}))
test('promotion period with zero platform fee preserves full author allocation minus seller',()=>assert.equal(quote({...base,authorUsd:'5.00',platformUsd:'0.00'}).authorNetUsd,'4.50'))
test('discounted price above 50 percent threshold',()=>assert.equal(quote({...base,originalUsd:'6.00'}).commissionUsd,'0.50'))
test('50 percent discount excluded',()=>assert.equal(quote({...base,originalUsd:'10.00'}).eligible,false))
test('deeper discount excluded',()=>assert.equal(quote({...base,originalUsd:'12.00'}).eligible,false))
test('Discover promotion excluded in staging scope',()=>assert.equal(quote({...base,source:'discover_promotion'}).eligible,false))
test('free item excluded',()=>assert.equal(quote({...base,paidUsd:'0.00',authorUsd:'0.00',platformUsd:'0.00'}).eligible,false))
test('author allocation too small',()=>assert.equal(quote({...base,authorUsd:'0.49',platformUsd:'4.51'}).eligible,false))
test('fractional cent exact USD preserved, no rounded charge',()=>assert.deepEqual(quote({originalUsd:'3.99',paidUsd:'3.99',authorUsd:'3.59',platformUsd:'0.40'}),{eligible:false,reason:'fractional_cent_policy_required',exactCommissionUsd:'0.399'}))
test('smallest cent-compatible commission',()=>assert.equal(quote({originalUsd:'0.10',paidUsd:'0.10',authorUsd:'0.09',platformUsd:'0.01'}).commissionUsd,'0.01'))
test('overpayment fails',()=>assert.throws(()=>quote({...base,originalUsd:'4.99'}),/INVALID_ALLOCATION/))
test('amount imbalance fails',()=>assert.throws(()=>quote({...base,authorUsd:'4.51'}),/INVALID_ALLOCATION/))
test('invalid amounts fail closed',()=>{for(const x of [5,'5','-5.00','5.000','NaN','Infinity',' 5.00',null,undefined])assert.throws(()=>quote({...base,paidUsd:x}),/INVALID_AMOUNT/)})
test('does not mutate input and result is immutable',()=>{const v=Object.freeze({...base});assert.equal(Object.isFrozen(quote(v)),true);assert.deepEqual(v,base)})

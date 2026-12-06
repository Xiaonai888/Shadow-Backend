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

import {quoteSellerPdfFundingV2 as quoteV2} from '../services/sellerPdfAccountingPolicy.service.js'
const v2 = {originalUsd:'10.00',paidUsd:'8.00',authorUsd:'7.20',platformUsd:'0.80',stageSharePercent:50,effectiveAuthorSharePercent:50}
test('V2 Shadow pays 10% of actual USD paid, not original or author income',()=>assert.deepEqual(quoteV2(v2),{eligible:true,fundingSource:'platform',reason:'eligible',commissionUsd:'0.800',authorNetUsd:'7.200',platformNetUsd:'0.000',centCompatible:true}))
test('V2 above 50% effective share uses author funding',()=>assert.deepEqual(quoteV2({...v2,effectiveAuthorSharePercent:70}),{eligible:true,fundingSource:'author',reason:'eligible',commissionUsd:'0.800',authorNetUsd:'6.400',platformNetUsd:'0.800',centCompatible:true}))
test('V2 Stage below 50 excluded even during 100% Boost',()=>assert.equal(quoteV2({...v2,stageSharePercent:40,effectiveAuthorSharePercent:100}).reason,'stage_below_50'))
test('V2 exact 50% paid excluded',()=>assert.equal(quoteV2({...v2,originalUsd:'16.00'}).reason,'discount_excluded'))
test('V2 deeper discount excluded',()=>assert.equal(quoteV2({...v2,originalUsd:'20.00'}).eligible,false))
test('V2 fails closed on missing or unverified Stage',()=>{for(const stage of [undefined,null,'50',NaN,Infinity,-1,101])assert.equal(quoteV2({...v2,stageSharePercent:stage}).reason,'stage_or_share_unverified')})
test('V2 rejects effective share below base Stage',()=>assert.equal(quoteV2({...v2,stageSharePercent:70}).reason,'stage_or_share_unverified'))
test('V2 no author debit if Shadow has no fee',()=>assert.deepEqual(quoteV2({...v2,authorUsd:'8.00',platformUsd:'0.00'}),{eligible:false,fundingSource:'none',reason:'funding_insufficient',commissionUsd:'0.000',authorNetUsd:'8.000',platformNetUsd:'0.000',centCompatible:true}))
test('V2 no silent shift to platform when author allocation insufficient',()=>assert.equal(quoteV2({...v2,effectiveAuthorSharePercent:70,authorUsd:'0.79',platformUsd:'7.21'}).reason,'funding_insufficient'))
test('V2 sub-cent amount is exact and explicitly not cent compatible',()=>assert.deepEqual(quoteV2({...v2,originalUsd:'3.99',paidUsd:'3.99',authorUsd:'3.59',platformUsd:'0.40',effectiveAuthorSharePercent:70}),{eligible:true,fundingSource:'author',reason:'eligible',commissionUsd:'0.399',authorNetUsd:'3.191',platformNetUsd:'0.400',centCompatible:false}))
test('V2 platform funded sub-cent amount stays exact',()=>assert.deepEqual(quoteV2({...v2,originalUsd:'3.99',paidUsd:'3.99',authorUsd:'3.59',platformUsd:'0.40'}),{eligible:true,fundingSource:'platform',reason:'eligible',commissionUsd:'0.399',authorNetUsd:'3.590',platformNetUsd:'0.001',centCompatible:false}))
test('V2 other purchase sources remain outside staging scope',()=>assert.equal(quoteV2({...v2,source:'discover_promotion'}).reason,'source_excluded'))
test('V2 invalid original or unbalanced amount throws',()=>{for(const patch of [{originalUsd:'0.00'},{authorUsd:'7.21'},{paidUsd:'11.00'}])assert.throws(()=>quoteV2({...v2,...patch}),/INVALID_ALLOCATION/)})
test('V2 free purchase excluded',()=>assert.equal(quoteV2({...v2,paidUsd:'0.00',authorUsd:'0.00',platformUsd:'0.00'}).eligible,false))
test('V2 quote immutable and preserves input',()=>{const input=Object.freeze({...v2});assert.equal(Object.isFrozen(quoteV2(input)),true);assert.deepEqual(input,v2)})

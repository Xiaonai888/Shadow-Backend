import test from 'node:test'
import assert from 'node:assert/strict'
import { getIncomeProtectionState, protectExistingRevenueShare, publicIncomeProtectionState } from '../services/authorIncomeProtectionContext.service.js'
const end = new Date('2026-12-11T00:00:00Z')
const before = new Date('2026-12-10T23:59:59Z')
const row = { author_id:'a', started_at:'2023-12-11T00:00:00Z', ends_at:end.toISOString(), lifetime_earnings_usd:'9999.99', completed_at:null }
test('no existing three-year event is ineligible',()=>assert.deepEqual(publicIncomeProtectionState(null,end),{active:false}))
test('before exact event end',()=>assert.equal(getIncomeProtectionState(row,before).active,false))
test('at exact event end and below threshold',()=>assert.equal(protectExistingRevenueShare(10,row,end).sharePercent,50))
test('keeps higher stage and events',()=>{for(const n of [50,60,80,100])assert.equal(protectExistingRevenueShare(n,row,end).sharePercent,n)})
test('threshold equality ends protection',()=>assert.equal(protectExistingRevenueShare(30,{...row,lifetime_earnings_usd:'10000'},end).sharePercent,30))
test('completion remains terminal after a later balance correction',()=>assert.equal(protectExistingRevenueShare(20,{...row,completed_at:end.toISOString()},end).sharePercent,20))
test('missing counter fails instead of silently granting',()=>assert.throws(()=>getIncomeProtectionState({...row,lifetime_earnings_usd:undefined},end)))
test('invalid completion marker fails',()=>assert.throws(()=>getIncomeProtectionState({...row,completed_at:'invalid'},end)))
test('UI only receives active status',()=>assert.deepEqual(publicIncomeProtectionState(row,end),{active:true}))

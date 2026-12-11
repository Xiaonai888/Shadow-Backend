import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuthorIncomeProtectionBatch } from '../services/authorIncomeProtectionBatch.service.js'
const end = '2026-12-11T00:00:00Z'
const before = '2026-12-10T23:59:59Z'
const row = { author_id:'a', started_at:'2023-12-11T00:00:00Z', ends_at:end,
  lifetime_earnings_usd:'9999.990000', completed_at:null }
const build = (loyaltyRows=[row], enabledAt=end) => createAuthorIncomeProtectionBatch({loyaltyRows,enabledAt})
test('default is disabled',()=>assert.equal(createAuthorIncomeProtectionBatch({loyaltyRows:[row]}).protectionAt('a',end).active,false))
test('no historical application before cutover',()=>assert.equal(build().protectionAt('a',before).active,false))
test('unknown author is inactive',()=>assert.equal(build().protectionAt('b',end).active,false))
test('crossing transaction retains protection and next transaction loses it',()=>{const b=build();assert.equal(b.protectionAt('a',end).minimumSharePercent,50);b.recordEarning('a',0.01,end);assert.equal(b.protectionAt('a',end).active,false)})
test('six decimal precision at threshold',()=>{const b=build([{...row,lifetime_earnings_usd:'9999.999999'}]);assert.equal(b.protectionAt('a',end).active,true);b.recordEarning('a',0.000001,end);assert.equal(b.protectionAt('a',end).active,false)})
test('authors are isolated',()=>{const b=build([row,{...row,author_id:'b'}]);b.recordEarning('a',1,end);assert.equal(b.protectionAt('a',end).active,false);assert.equal(b.protectionAt('b',end).active,true)})
test('stored completion survives a later refund',()=>assert.equal(build([{...row,completed_at:end}]).protectionAt('a',end).active,false))
test('no new rule while three-year period remains active',()=>assert.equal(build([{...row,ends_at:'2027-01-01T00:00:00Z'}]).protectionAt('a',end).active,false))
test('missing and negative financial inputs are rejected',()=>{assert.throws(()=>build([{...row,lifetime_earnings_usd:null}]));assert.throws(()=>build().recordEarning('a',-1,end))})
test('duplicate author context is rejected',()=>assert.throws(()=>build([row,row])))

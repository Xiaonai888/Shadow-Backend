import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCharacterSlotPurchase, characterPurchaseEnabled, CHARACTER_SLOT_DIAMONDS } from '../src/services/authorCharacterPurchasePolicy.service.js'
const id='00000000-0000-4000-8000-000000000001'
const valid={quantity:1,request_id:id,expected_unit_price_diamonds:10}
test('price is fixed at ten diamonds',()=>assert.equal(CHARACTER_SLOT_DIAMONDS,10))
test('normalizes authenticated RPC input only',()=>assert.deepEqual(normalizeCharacterSlotPurchase({...valid,user_id:'other',price:0}),{p_quantity:1,p_request_id:id,p_expected_unit_price_diamonds:10}))
test('maximum quantity is accepted',()=>assert.equal(normalizeCharacterSlotPurchase({...valid,quantity:1000}).p_quantity,1000))
test('rejects zero negative decimal string and oversized quantities',()=>{for(const quantity of [0,-1,1.5,'1',1001,NaN,Infinity,null]) assert.throws(()=>normalizeCharacterSlotPurchase({...valid,quantity}),{code:'CHARACTER_INVALID_PURCHASE'})})
test('rejects client price manipulation',()=>{for(const price of [0,1,9,11,'10',null]) assert.throws(()=>normalizeCharacterSlotPurchase({...valid,expected_unit_price_diamonds:price}),{code:'CHARACTER_PRICE_CHANGED'})})
test('rejects old cents contract',()=>assert.throws(()=>normalizeCharacterSlotPurchase({quantity:1,request_id:id,expected_unit_price_cents:10}),{code:'CHARACTER_PRICE_CHANGED'}))
test('requires valid idempotency key',()=>assert.throws(()=>normalizeCharacterSlotPurchase({...valid,request_id:'invalid'}),{code:'CHARACTER_INVALID_ID'}))
test('rejects invalid request bodies',()=>{for(const body of [null,[],1,'']) assert.throws(()=>normalizeCharacterSlotPurchase(body),{code:'CHARACTER_INVALID_PURCHASE'})})
test('feature disabled unless explicitly enabled',()=>{assert.equal(characterPurchaseEnabled({}),false);assert.equal(characterPurchaseEnabled({AUTHOR_CHARACTER_SLOT_PURCHASE_ENABLED:'false'}),false);assert.equal(characterPurchaseEnabled({AUTHOR_CHARACTER_SLOT_PURCHASE_ENABLED:'true'}),true)})

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createChatAutoDeleteIdlePolicy, chatAutoDeleteOutcome,
  CHAT_AUTO_DELETE_BASE_MS as BASE, CHAT_AUTO_DELETE_MAX_IDLE_MS as MAX,
} from '../services/chatAutoDeleteIdlePolicy.service.js'

test('default off retains two-minute successful polling', () => {
  const p = createChatAutoDeleteIdlePolicy()
  for(let i=0;i<12;i++) assert.equal(p.next({ok:true,expired_messages:0}),BASE)
})
test('requires three confirmed empty responses before the bounded backoff', () => {
  const p = createChatAutoDeleteIdlePolicy({enabled:()=>true})
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
  assert.equal(p.next({ok:true,expired_messages:0}),MAX)
  assert.equal(p.next({ok:true,expired_messages:0}),MAX)
})
test('productive delete resets the streak and uses baseline immediately', () => {
  const p = createChatAutoDeleteIdlePolicy({enabled:()=>true})
  for(let i=0;i<3;i++) p.next({ok:true,expired_messages:0})
  assert.equal(p.next({ok:true,expired_messages:1}),BASE)
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
})
test('failed RPC retries on existing bounded backoff and clears idle streak', () => {
  const p = createChatAutoDeleteIdlePolicy({enabled:()=>true})
  for(let i=0;i<3;i++) p.next({ok:true,expired_messages:0})
  assert.equal(p.next({ok:false}),240000)
  assert.equal(p.next({ok:false}),300000)
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
})
test('unknown, busy, skipped and malformed results cannot authorize slower polling', () => {
  const p = createChatAutoDeleteIdlePolicy({enabled:()=>true})
  for(let i=0;i<2;i++) p.next({ok:true,expired_messages:0})
  for(const r of [{ok:true},{ok:true,skipped:true,expired_messages:0},{ok:true,expired_messages:'0'},null]){
    assert.equal(chatAutoDeleteOutcome(r),'unavailable')
    assert.equal(p.next(r),BASE)
  }
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
})
test('changing flag to off immediately restores baseline', () => {
  let on=true
  const p=createChatAutoDeleteIdlePolicy({enabled:()=>on})
  for(let i=0;i<3;i++) p.next({ok:true,expired_messages:0})
  on=false
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
  on=true
  assert.equal(p.next({ok:true,expired_messages:0}),BASE)
})
test('restart begins from two-minute polling even when enabled', () => {
  const prior=createChatAutoDeleteIdlePolicy({enabled:()=>true})
  for(let i=0;i<3;i++) prior.next({ok:true,expired_messages:0})
  assert.equal(prior.next({ok:true,expired_messages:0}),MAX)
  const fresh=createChatAutoDeleteIdlePolicy({enabled:()=>true})
  assert.equal(fresh.next({ok:true,expired_messages:0}),BASE)
})
test('invalid settings fail fast; successful count must be nonnegative integer', () => {
  assert.throws(()=>createChatAutoDeleteIdlePolicy({maxIdleMs:360000}), /INVALID/)
  for(const n of [-1,NaN,Infinity,1.5,null]) assert.equal(chatAutoDeleteOutcome({ok:true,expired_messages:n}),'unavailable')
})

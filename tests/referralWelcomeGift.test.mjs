import test from 'node:test'
import assert from 'node:assert/strict'
import { REFERRAL_WELCOME_GIFT as gift, isReferralWelcomeGiftMail, canExpireReaderMail } from '../src/services/referralWelcomeGiftPolicy.service.js'
import { createReferralWelcomeGiftService } from '../src/services/referralWelcomeGift.service.js'

const userId = '11111111-1111-4111-8111-111111111111'
const mailId = '22222222-2222-4222-8222-222222222222'
const valid = (already_claimed = false) => ({ ok: true, already_claimed, coins: 20000, vouchers: 100, mail: { id: mailId, user_id: userId, reference_id: gift.referenceId, mail_type: 'reward', action_type: 'claim', claimed_at: '2026-12-15T00:00:00Z' } })
const claim = service => service.claim({ userId, mailId })

test('fixed reward and independent exact reference', () => {
  assert.equal(gift.coins, 20000)
  assert.equal(gift.vouchers, 100)
  assert.equal(isReferralWelcomeGiftMail({ reference_id: gift.referenceId }), true)
  assert.equal(isReferralWelcomeGiftMail({ reference_id: gift.referenceId + '_extra' }), false)
})
test('only unclaimed welcome gift is protected from expiration', () => {
  assert.equal(canExpireReaderMail({ reference_id: gift.referenceId, claimed_at: null }), false)
  assert.equal(canExpireReaderMail({ reference_id: gift.referenceId, claimed_at: valid().mail.claimed_at }), true)
  assert.equal(canExpireReaderMail({ reference_id: 'other', claimed_at: null }), true)
})
test('claim uses one RPC and no client-provided reward values', async () => {
  const calls = []
  const service = createReferralWelcomeGiftService({ rpc: async (...args) => { calls.push(args); return { data: valid(), error: null } } })
  assert.deepEqual(await claim(service), valid())
  assert.deepEqual(calls, [['shadow_referral_welcome_gift_claim_v1', { p_user_id: userId, p_mail_id: mailId }]])
})
test('successful replay accepts the same durable claim', async () => {
  const service = createReferralWelcomeGiftService({ rpc: async () => ({ data: valid(true), error: null }) })
  assert.equal((await claim(service)).already_claimed, true)
})
test('invalid IDs never reach database', async () => {
  const service = createReferralWelcomeGiftService({ rpc: async () => assert.fail('unexpected RPC') })
  await assert.rejects(service.claim({ userId: 'bad', mailId }), { code: 'REFERRAL_WELCOME_GIFT_INVALID_ID' })
})
test('reject partial grant, wrong account, wrong mail type and missing claim timestamp', async () => {
  for (const data of [ { ...valid(), vouchers: 0 }, { ...valid(), mail: { ...valid().mail, user_id: mailId } }, { ...valid(), mail: { ...valid().mail, mail_type: 'admin' } }, { ...valid(), mail: { ...valid().mail, claimed_at: null } } ]) {
    await assert.rejects(claim(createReferralWelcomeGiftService({ rpc: async () => ({ data, error: null }) })), { code: 'REFERRAL_WELCOME_GIFT_INVALID_RESPONSE' })
  }
})
test('database failure is fail-closed; never falls back to old claim', async () => {
  const service = createReferralWelcomeGiftService({ rpc: async () => ({ data: null, error: { message: 'internal failure' } }) })
  await assert.rejects(claim(service), { code: 'REFERRAL_WELCOME_GIFT_CLAIM_FAILED' })
})
test('missing gift is mapped to 404', async () => {
  const service = createReferralWelcomeGiftService({ rpc: async () => ({ error: { message: 'REFERRAL_WELCOME_GIFT_NOT_FOUND' } }) })
  await assert.rejects(claim(service), { code: 'REFERRAL_WELCOME_GIFT_NOT_FOUND', status: 404 })
})

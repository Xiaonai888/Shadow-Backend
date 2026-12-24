import test from 'node:test'
import assert from 'node:assert/strict'
import { patchAuthorStoreRoutes, patchTelegramReport } from '../scripts/apply-telegram-withdrawal-integration.mjs'
import { withdrawalMiniAppActions } from '../src/telegramWithdrawal/reportActions.js'

const UUID = '00000000-0000-4000-8000-000000000001'
const routes = `import authorStoreCustomDeliveryRoutes from './authorStoreCustomDelivery.routes.js'\nrouter.post(\n  '/telegram/withdrawal-webhook',\n  handleWithdrawalTelegramWebhook\n)`
const report = `import { supabase } from '../config/supabase.js'
function nativeQrEnabled() {
  return process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_ENABLED === 'true' && Boolean(webhookSecret())
}
  if (status === 'in_review') keyboard.push([action('✅ Approve', 'approve'), action('❌ Reject', 'reject')])
  if (status === 'approved') {
    keyboard.push([action('💳 Record Payment', 'payment')])
    if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) keyboard.push([action('❌ Reject', 'reject')])
  }
      const view = action === 'wdqr' ? buildWithdrawalQrView(latest) : null
      if (view) {
        try { await edit(view) }
        catch { await edit(buildWithdrawalQrView(latest, { withImage: false })) }
      } else {
        await edit(buildWithdrawalTelegramReport(latest, snapshot, { nativeQr: true }))
      }`
test('author-store routes patched exactly once', () => {
  const patched = patchAuthorStoreRoutes(routes)
  assert.match(patched, /withdrawal-miniapp/)
  assert.equal(patchAuthorStoreRoutes(patched), patched)
})
test('withdrawal report patched exactly once', () => {
  const patched = patchTelegramReport(report)
  assert.match(patched, /withdrawalMiniAppActions/)
  assert.match(patched, /deliverWithdrawalQr/)
  assert.equal(patchTelegramReport(patched), patched)
})
test('fails without exact matching source; no blind destructive overwrite', () => {
  assert.throws(() => patchAuthorStoreRoutes('unrelated code'), /anchor missing/)
  assert.throws(() => patchTelegramReport('unrelated code'), /anchor missing/)
})
test('no financial buttons unless enabled', () => {
  assert.equal(withdrawalMiniAppActions({ id: UUID, status: 'in_review' }, {}), null)
})
test('Approve and Reject available for new request', () => {
  const env = { TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED: 'true', TELEGRAM_WITHDRAWAL_BOT_USERNAME: 'shadowwithdrawalnotifybot', TELEGRAM_WITHDRAWAL_MINI_APP_NAME: 'withdrawal' }
  const rows = withdrawalMiniAppActions({ id: UUID, status: 'in_review' }, env)
  assert.equal(rows.length, 2)
  assert.match(rows[0][0].url, /startapp=approve_/)
  assert.match(rows[1][0].url, /startapp=reject_/)
})
test('Recorded transfer cannot be rejected from Telegram buttons', () => {
  const env = { TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED: 'true', TELEGRAM_WITHDRAWAL_BOT_USERNAME: 'shadowwithdrawalnotifybot', TELEGRAM_WITHDRAWAL_MINI_APP_NAME: 'withdrawal' }
  const rows = withdrawalMiniAppActions({ id: UUID, status: 'approved', paid_transaction_id: 'TXN-001' }, env)
  assert.equal(rows.length, 1)
  assert.equal(withdrawalMiniAppActions({ id: UUID, status: 'paid' }, env).length, 0)
})

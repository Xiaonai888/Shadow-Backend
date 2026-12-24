import { buildWithdrawalMiniAppLink } from './miniAppStart.js'

// No financial Telegram action is enabled without the dedicated secure Mini App.
export function withdrawalMiniAppActions(withdrawal, env = process.env) {
  if (env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED !== 'true') return null
  const bot = String(env.TELEGRAM_WITHDRAWAL_BOT_USERNAME || '').replace(/^@+/, '').trim()
  const app = String(env.TELEGRAM_WITHDRAWAL_MINI_APP_NAME || '').trim()
  if (!bot || !app) throw Error('Telegram withdrawal Mini App name and bot are required')
  if (!['in_review', 'approved'].includes(withdrawal.status)) return []
  const link = (label, mode) => [{ text: label, url: buildWithdrawalMiniAppLink({ bot, app, id: withdrawal.id, mode }) }]
  const actions = [link('✅ Approve', 'approve')]
  if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) {
    actions.push(link('❌ Reject', 'reject'))
  }
  return actions
}

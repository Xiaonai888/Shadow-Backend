import { buildWithdrawalMiniAppLink } from './miniAppStart.js';
// Do not enable until the authenticated financial API and Passkey are deployed.
export function withdrawalMiniAppActions(withdrawal, env = process.env) {
  if (env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED !== 'true') return null;
  const bot = env.TELEGRAM_WITHDRAWAL_BOT_USERNAME;
  const app = env.TELEGRAM_WITHDRAWAL_MINI_APP_NAME;
  if (!bot || !app) throw new Error('Withdrawal Mini App configuration missing');
  if (!['in_review','approved'].includes(withdrawal.status)) return [];
  const action = (text,mode) => [{text,url:buildWithdrawalMiniAppLink({bot,app,id:withdrawal.id,mode})}];
  const rows = [action('✅ Approve','approve')];
  if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) rows.push(action('❌ Reject','reject'));
  return rows;
}

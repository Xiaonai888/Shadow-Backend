import { verifyTelegramIdentity } from './telegramIdentity.js';
import { parseWithdrawalStart } from './miniAppStart.js';
// Bind each request to the signed Telegram launch parameter, not initDataUnsafe.
export function verifyWithdrawalRequestScope(initData, body, options) {
  const identity = verifyTelegramIdentity(initData, options);
  const scope = parseWithdrawalStart(new URLSearchParams(initData).get('start_param'));
  if (body?.id !== scope.id || (body.mode !== undefined && body.mode !== scope.mode)) throw new Error('Withdrawal scope mismatch');
  return Object.freeze({...identity,...scope});
}
export function requireWithdrawalMode(scope, mode) {
  if (!scope || scope.mode !== mode) throw new Error('Withdrawal action denied');
}

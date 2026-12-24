import { createHmac, timingSafeEqual } from 'node:crypto';

// Verify Telegram Mini App initData on the server, never initDataUnsafe.
export function verifyTelegramIdentity(initData, { botToken, now = Date.now(), maxAgeSeconds = 300 } = {}) {
  if (!botToken || typeof initData !== 'string' || !initData || initData.length > 16384) throw new Error('Telegram authentication unavailable');
  const params = new URLSearchParams(initData);
  const seen = new Set();
  for (const [key] of params) { if (seen.has(key)) throw new Error('Duplicate Telegram field'); seen.add(key); }
  const hash = params.get('hash');
  if (!/^[a-f0-9]{64}$/i.test(hash || '')) throw new Error('Invalid Telegram signature');
  params.delete('hash');
  const check = [...params].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash,'hex'))) throw new Error('Invalid Telegram signature');
  const date = Number(params.get('auth_date'));
  const age = Math.floor(now / 1000) - date;
  if (!Number.isSafeInteger(date) || date <= 0 || age < -30 || age > maxAgeSeconds) throw new Error('Telegram session expired');
  let user; try { user = JSON.parse(params.get('user')); } catch { throw new Error('Invalid Telegram user'); }
  if (!Number.isSafeInteger(user?.id) || user.id <= 0 || user.is_bot === true) throw new Error('Invalid Telegram user');
  return Object.freeze({ telegramUserId: user.id, authDate: date });
}

// Group membership alone must not grant financial authority. The caller must
// resolve a pre-enrolled Shadow administrator and enforce existing Passkey rules.
export async function authorizeWithdrawalOperator(initData, { botToken, chatId, getChatMember, resolveAdmin, now } = {}) {
  const identity = verifyTelegramIdentity(initData, { botToken, now });
  if (!/^-\d+$/.test(String(chatId)) || typeof getChatMember !== 'function' || typeof resolveAdmin !== 'function') throw new Error('Withdrawal authorization unavailable');
  const member = await getChatMember(String(chatId), identity.telegramUserId);
  if (!['creator','administrator'].includes(member?.status) || member?.user?.id !== identity.telegramUserId) throw new Error('Withdrawal access denied');
  const admin = await resolveAdmin(identity.telegramUserId);
  if (!admin?.id || admin.active !== true || admin.canManageWithdrawals !== true) throw new Error('Withdrawal access denied');
  return Object.freeze({ ...identity, adminId: admin.id });
}

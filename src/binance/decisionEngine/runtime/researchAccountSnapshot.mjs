import { positive, nonnegative } from '../risk/riskConfig.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function normalizeResearchAccountId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw Error('INVALID_ACCOUNT_ID');
  return value.toLowerCase();
}
export function isResearchObservationFresh(at, nowMs) {
  return Number.isSafeInteger(at) && at >= 0 && Number.isSafeInteger(nowMs) &&
    nowMs >= at && nowMs - at <= 15000;
}

/**
 * Require an account-wide, trusted Spot Demo snapshot in USDT.
 * The existing per-symbol execution snapshot does NOT supply all of these
 * aggregates. Never fabricate missing equity, total exposure or daily loss.
 * No credential, exchange API, query or execution permission here.
 */
export function normalizeResearchAccountSnapshot({ accountId, account, nowMs } = {}) {
  const id = normalizeResearchAccountId(accountId);
  if (normalizeResearchAccountId(account?.accountId) !== id || account.mode !== 'SPOT_DEMO' ||
      !isResearchObservationFresh(account.at, nowMs)) throw Error('ACCOUNT_SNAPSHOT_UNVERIFIED');
  const equity = positive(account.equity), available = nonnegative(account.available);
  const exposure = nonnegative(account.exposure);
  nonnegative(account.dailyLoss);
  if (available > equity || exposure > equity || !Number.isSafeInteger(account.openPositions) ||
      account.openPositions < 0) throw Error('ACCOUNT_CAPITAL_INVALID');
  return Object.freeze({ accountId: id, mode: 'SPOT_DEMO', at: account.at,
    equity: account.equity, available: account.available, exposure: account.exposure,
    dailyLoss: account.dailyLoss, openPositions: account.openPositions });
}

import {units} from './demoRiskPolicy.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;

/**
 * Explicit, account-bound policy. This returns a policy reader, not an enable switch.
 * Runtime and database controls must independently authorize any submission.
 */
export function createDemoTradingPolicy({
  accountId,
  symbols = [],
  maxOrderQuote,
  maxExposureQuote,
  enabled = () => false
} = {}) {
  if (typeof accountId !== 'string' || !UUID.test(accountId) ||
      !Array.isArray(symbols) || symbols.length < 1 || symbols.length > 20 ||
      symbols.some(s => typeof s !== 'string' || !SYMBOL.test(s)) ||
      new Set(symbols).size !== symbols.length ||
      typeof enabled !== 'function') {
    throw Error('INVALID_DEMO_POLICY');
  }

  let order, exposure;
  try {
    order = units(maxOrderQuote);
    exposure = units(maxExposureQuote);
  } catch {
    throw Error('INVALID_DEMO_POLICY');
  }
  // Conservative technical ceilings for isolated Spot Testnet testing.
  if (order <= 0n || exposure < order ||
      order > units('1000') || exposure > units('10000')) {
    throw Error('INVALID_DEMO_POLICY');
  }

  const scope = accountId.toLowerCase();
  const allowed = Object.freeze([...symbols]);
  return Object.freeze(async function policyFor(requestedAccountId) {
    if (typeof requestedAccountId !== 'string' || requestedAccountId.toLowerCase() !== scope) {
      throw Error('ACCOUNT_MISMATCH');
    }
    return Object.freeze({
      enabled: enabled() === true,
      symbols: allowed,
      maxOrderQuote,
      maxExposureQuote
    });
  });
}

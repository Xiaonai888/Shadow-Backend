// Batch 116: strict, synchronous input boundary for existing Spot Demo research.
// Not an approval, reservation, order, quote verifier, or execution permit.
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const INTERVALS = new Set(['5m', '15m', '1h', '4h']);
const deny = status => Object.freeze({ ok: false, status, researchOnly: true, executionAllowed: false });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateResearchDecisionScope({ symbol, interval, nowMs, scope } = {}) {
  if (typeof symbol !== 'string' || !SYMBOL.test(symbol) || !INTERVALS.has(interval) ||
      !Number.isSafeInteger(nowMs) || nowMs < 0 || !record(scope)) return deny('INVALID_RESEARCH_SCOPE');
  const { controls, account, protective, riskConfig } = scope;
  if (!record(controls) || controls.mode !== 'SPOT_DEMO' ||
      controls.manualStop !== false || controls.entriesPaused !== false ||
      controls.pendingOrder !== false || controls.accountSwitchPending !== false) return deny('CONTROL_BLOCKED');
  if (!record(account) || account.mode !== 'SPOT_DEMO' || account.symbol !== symbol ||
      !Number.isSafeInteger(account.at) || account.at > nowMs ||
      nowMs - account.at > 15000) return deny('ACCOUNT_UNVERIFIED');
  if (!record(protective) || protective.symbol !== symbol || protective.interval !== interval ||
      !record(riskConfig) || riskConfig.scope !== 'spot_demo') return deny('RISK_SCOPE_MISMATCH');
  // Keep all values in the trusted backend context; never manufacture risk limits.
  return Object.freeze({ ok: true, status: 'RESEARCH_SCOPE_VALID',
    account, protective, riskConfig, controls, researchOnly: true, executionAllowed: false });
}

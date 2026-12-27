import {orderIntent} from './orderIntent.mjs';
import {decimal18} from './demoRiskState.mjs';
import {createDemoRiskState} from './demoRiskState.mjs';
import {createDemoPositionProvider} from './demoPositionProvider.mjs';
import {createDemoRiskSnapshot} from './demoRiskSnapshot.mjs';
import {createDemoMarketData} from './demoMarketData.mjs';
import {createDemoBalanceData} from './demoBalanceData.mjs';
import {createDemoAtomicStore} from './demoAtomicStore.mjs';
import {createOrderSafety} from './orderSafety.mjs';
import {createDemoOrderExecution} from './demoOrderExecution.mjs';
import {createGuardedDemoExecution} from './guardedDemoExecution.mjs';
import {createDemoOrderSubmit} from './demoOrderSubmit.mjs';
import {createOrderRecoveryStore} from './orderRecoveryStore.mjs';
import {createRecoveryCredentials} from './recoveryCredentials.mjs';
import {createActiveAccount} from './activeAccount.mjs';
import {createAccountStore} from './accountStore.mjs';
import {createDemoRiskRuntimeAssembly} from './demoRiskRuntimeAssembly.mjs';
import {createDemoRiskEvidenceReader} from './demoRiskEvidenceReader.mjs';
import {createDemoRiskPortfolioProvider} from './demoRiskPortfolioProvider.mjs';

const deny = status => Object.freeze({status, executionAllowed: false});

/**
 * OFF by default. Production's default store ONLY accepts atomic protected
 * reservations, and an independent reviewed approval callback is REQUIRED.
 * The reviewed callback is deliberately not implemented or enabled by this batch:
 * exchange-side quote event timing, fill semantics, partial fills and recovery remain
 * unverified. The testnet quote reader provides only bounded SERVER receipt timing. Do not connect a browser request to this runtime.
 * Test seams using an explicitly injected reservationStore retain legacy behavior
 * to preserve existing test contracts; they must never be used by production.
 */
export function createDemoTradingRuntime({
  client,
  vault,
  policyFor,
  enabled = () => false,
  executionEnabled = () => false,
  protectiveExecutionEnabled = () => false,
  reviewedExecutionFor,
  fetcher = fetch,
  clock = Date.now,
  activeAccount,
  credentialsFor,
  marketFor,
  balanceFor,
  positionFor,
  stateFor,
  reservationStore,
  submit,
  markUnknown
} = {}) {
  if (typeof policyFor !== 'function' || typeof enabled !== 'function' ||
      typeof executionEnabled !== 'function' || typeof protectiveExecutionEnabled !== 'function' ||
      (reviewedExecutionFor !== undefined && typeof reviewedExecutionFor !== 'function')) {
    throw Error('RUNTIME_CONFIGURATION_REQUIRED');
  }

  const production = reservationStore == null;
  // In production a third gate and audited evidence are mandatory for all orders.
  const gate = () => enabled() === true && executionEnabled() === true &&
    (!production || protectiveExecutionEnabled() === true);
  const active = activeAccount ?? createActiveAccount({store: createAccountStore(client)});
  const credentials = credentialsFor ?? createRecoveryCredentials({client, vault});
  const riskState = stateFor ?? createDemoRiskState({client, clock});
  const market = marketFor ?? createDemoMarketData({fetcher, clock});
  const balance = balanceFor ?? createDemoBalanceData({fetcher, clock});
  const position = positionFor ?? createDemoPositionProvider({stateFor: riskState});
  const reservation = reservationStore ?? createDemoAtomicStore(client, {quoteFor: market, clock});
  const submitOrder = submit ?? createDemoOrderSubmit({fetcher, clock});
  const unknown = markUnknown ?? createOrderRecoveryStore(client).markUnknown;

  // Only a separate, server-side review may authorize a protected testnet order.
  // Merely presenting a researchOnly plan or EXIT_PREVIEW is NEVER sufficient.
  const reviewed = async (intent, protection) => {
    if (!production) return true; // Explicit test-only injected store.
    if (!gate() || !protection || typeof protection !== 'object' ||
        protection.kind !== (intent.side === 'BUY' ? 'ENTRY_DRAFT' : 'EXIT_TRIGGER') ||
        typeof reviewedExecutionFor !== 'function') return false;
    try { return (await reviewedExecutionFor({intent,protection})) === true && gate(); }
    catch { return false; }
  };

  const snapshotFor = createDemoRiskSnapshot({
    marketFor: market,
    balanceFor: balance,
    credentialsFor: credentials,
    positionFor: position,
    clock
  });
  const accountEvidenceFor = createDemoRiskEvidenceReader({
  client,
  clock
});

const portfolioFor = createDemoRiskPortfolioProvider({
  accountEvidenceFor,
  marketFor: market,
  clock
});

const riskChecks = createDemoRiskRuntimeAssembly({
  client,
  enabled: gate,
  policyFor,
  portfolioFor,
  marketFor: market,
  stateFor: riskState,
  clock
});

const safety = createOrderSafety({
  store: reservation,
  activeAccount: active,
  enabled: gate
});

  const checkedSubmit = async (intent, secret) => {
    if (!gate()) throw Error('TRADING_STOPPED');
    if ((await active.current())?.id !== intent.accountId) throw Error('ACCOUNT_CHANGED');
    const state = await riskState(intent.accountId, intent.symbol);
    if (state?.enabled !== true || state.pending !== true ||
        decimal18(state.maxDailyLoss) <= 0n ||
        decimal18(state.dailyPnl) <= -decimal18(state.maxDailyLoss)) {
      throw Error('RISK_CHANGED');
    }
    // Second independent check after reservation, before exchange I/O.
    if (!gate() || (production && !await reviewed(intent, pendingProtection))) {
      throw Error('PROTECTION_REVIEW_REVOKED');
    }
    if (
  production &&
  intent.side === 'BUY' &&
  !await riskChecks.beforeSubmission(intent)
) {
  throw Error('PRE_SUBMIT_RISK_REJECTED');
}

if (!gate()) throw Error('TRADING_STOPPED');

return submitOrder(intent, secret);
  };

  // Runtime is single-flight, so the protection belongs to only the current run.
  let pendingProtection = null;
  const execution = createDemoOrderExecution({
    enabled: gate,
    safety,
    riskChecks,
    credentialsFor: credentials,
    submit: checkedSubmit,
    markUnknown: unknown
  });
  const guarded = createGuardedDemoExecution({
    execution, snapshotFor, policyFor, enabled: gate, clock
  });

  let busy = false;
  return Object.freeze({
    async run(input) {
      if (!gate()) return deny('DISABLED');
      if (busy) return deny('BUSY');
      busy = true;
      try {
        const intent = orderIntent(input);
        if (production && !await reviewed(intent, input?.protection)) return deny('PROTECTION_REVIEW_REQUIRED');
        if ((await active.current())?.id !== intent.accountId) return deny('ACCOUNT_CHANGED');
        if (!gate()) return deny('DISABLED');

if (
  production &&
  intent.side === 'BUY' &&
  !await riskChecks.beforeReservation(intent)
) {
  return deny('PORTFOLIO_RISK_REJECTED');
}

if (!gate()) return deny('DISABLED');

pendingProtection = input?.protection ?? null;
        const request = pendingProtection === null ? intent :
          Object.freeze({...intent, protection: pendingProtection});
        const result = await guarded.run(request);
        return Object.freeze({...result, executionAllowed: false});
      } catch {
        return deny('UNAVAILABLE');
      } finally {
        pendingProtection = null;
        busy = false;
      }
    }
  });
}

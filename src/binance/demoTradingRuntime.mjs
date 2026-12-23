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

const deny = status => Object.freeze({status, executionAllowed: false});

/**
 * One internal, on-demand Spot Testnet execution path.
 * NOT mounted to HTTP, NOT scheduled, and OFF by default.
 * Inputs must originate from a trusted server-side decision, never a request body.
 * No live Binance endpoint is used by the provided exchange adapters.
 */
export function createDemoTradingRuntime({
  client,
  vault,
  policyFor,
  enabled = () => false,
  executionEnabled = () => false,
  fetcher = fetch,
  clock = Date.now,
  // Test seams; production callers should use the default adapters.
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
      typeof executionEnabled !== 'function') throw Error('RUNTIME_CONFIGURATION_REQUIRED');

  const gate = () => enabled() === true && executionEnabled() === true;
  const active = activeAccount ?? createActiveAccount({store: createAccountStore(client)});
  const credentials = credentialsFor ?? createRecoveryCredentials({client, vault});
  const riskState = stateFor ?? createDemoRiskState({client, clock});
  const market = marketFor ?? createDemoMarketData({fetcher, clock});
  const balance = balanceFor ?? createDemoBalanceData({fetcher, clock});
  const position = positionFor ?? createDemoPositionProvider({stateFor: riskState});
  const reservation = reservationStore ?? createDemoAtomicStore(client);
  const submitOrder = submit ?? createDemoOrderSubmit({fetcher, clock});
  const unknown = markUnknown ?? createOrderRecoveryStore(client).markUnknown;

  const snapshotFor = createDemoRiskSnapshot({
    marketFor: market,
    balanceFor: balance,
    credentialsFor: credentials,
    positionFor: position,
    clock
  });
  const safety = createOrderSafety({store: reservation, activeAccount: active, enabled: gate});

  // Never submit on a stale account/stop state, even after a successful reservation.
  // A stop occurring AFTER this check cannot cancel an already in-flight exchange order.
  const checkedSubmit = async (intent, secret) => {
    if (!gate()) throw Error('TRADING_STOPPED');
    if ((await active.current())?.id !== intent.accountId) throw Error('ACCOUNT_CHANGED');
    const state = await riskState(intent.accountId, intent.symbol);
    if (state?.enabled !== true || state.pending !== true ||
        decimal18(state.maxDailyLoss) <= 0n ||
        decimal18(state.dailyPnl) <= -decimal18(state.maxDailyLoss)) {
      throw Error('RISK_CHANGED');
    }
    if (!gate()) throw Error('TRADING_STOPPED');
    return submitOrder(intent, secret);
  };

  const execution = createDemoOrderExecution({
    enabled: gate,
    safety,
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
        // Validate the deterministic decision ID and account scope before I/O.
        const intent = orderIntent(input);
        if ((await active.current())?.id !== intent.accountId) return deny('ACCOUNT_CHANGED');
        if (!gate()) return deny('DISABLED');
        const result = await guarded.run(intent);
        return Object.freeze({...result, executionAllowed: false});
      } catch {
        // No network retries. An ambiguous submitted order is retained for recovery.
        return deny('UNAVAILABLE');
      } finally {
        busy = false;
      }
    }
  });
}

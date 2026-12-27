# No.07 / Batch 10 — Trusted protective scope (five NEW files)

Baseline: `Xiaonai888/Shadow-Backend`, GitHub `main` tree `dcf0b34541db40513e5238e7105d2fff984bb540` (2026-12-27). This batch is **read-only staging**, not an automatic SL/TP executor. It includes two source modules, two tests, and this guide. No SQL, routes, existing modules, flags, exchange orders, new scheduler, deployment or production mount.

## Trusted source and SQL contract

`createProtectiveExitTrustedScopeReader` takes a fixed, server-owned research account ID. Its only invocation argument is `scheduledTime`; it will not accept client-owned account, reservation, symbol or prices.

On each *eligible* read it:
1. Validates the 5-minute server slot against the clock.
2. Confirms the single active account using `public.binance_bot_active_account` and connected status using `public.binance_bot_accounts`, with minimal SELECT columns and no credential retrieval.
3. Reads at most **two** `public.binance_bot_protective_state` rows for that account. Exactly one is required. Multiple entries **fail closed**, even if only one is currently armed. This is deliberate, conservative behavior, NOT complete multi-position support.
4. Calls the repo's existing `createDemoProtectionDurableReader(client).read(scope)`, which invokes `public.binance_bot_demo_protection_snapshot` from `sql/124_demo_protection_snapshot.sql`. Only `ARMED_SNAPSHOT`, with exact scope and `researchOnly:true`, `executionAllowed:false`, is accepted. SQL checks position revision, active account and pending orders. There is no write or automatic bind/arm.
5. Rechecks current account and exact scheduled slot and enforces a 3-second **elapsed-time check**, which is NOT a network timeout. In-flight DB calls can still hang until their underlying timeout; `close()` waits for them.

The caller must use a service-role database client in the **isolated dedicated backend worker**, with database SELECT privileges and SQL 124 installed. No tables or RPCs are created in this batch. No user-provided `accountId` / `quote` / `scopeForTick` is trusted.

## Explicit optional wiring (not auto-mounted)

Only a backend worker owner may construct these trusted dependencies:

```js
import {createDemoProtectionDurableReader} from '../../demoProtectionDurableReader.mjs';
import {createDemoProtectionMonitor} from '../../demoProtectionMonitor.mjs';
import {createDemoMarketData} from '../../demoMarketData.mjs';
import {createProtectiveExitTrustedScopeHookAssembly} from './protectiveExitTrustedScopeHookAssembly.mjs';

const gate = () => false; // MUST remain false until an explicit isolated staging approval
const reader = createDemoProtectionDurableReader(client, {clock});
const fixed = createDemoProtectionMonitor({
  reader, quoteFor: createDemoMarketData({fetcher, clock}), enabled: gate, clock
});
const monitor = createProtectiveExitTrustedScopeHookAssembly({
  client, reader, accountId: trustedResearchAccountId, fixed,
  enabled: gate, isolatedStaging: gate, clock
});
// Only a preconstructed monitor.hook can be passed into the existing
// demoDatabaseWorkerEntrypointAssembly protectiveHook injection point.
// Never create a separate schedule / process owner / signal listener.
// On shutdown: await monitor.close() AFTER the existing owner drains.
```

IMPORTANT: Code above is illustrative; there is **no** application boot import or automatic opt-in. The optional hook path added in Batch09 is still default disabled. `createDemoMarketData` returns a **server-receipt Testnet quote**, not a verified exchange event. Even a STOP_LOSS preview yields only `FIXED_SIGNAL_MANUAL_REVIEW`. No risk bypass, SELL submission, reservation, retry, claim release or recovery is authorized. The existing SQL 107 durable reservation is a separate audited action; this batch cannot call it.

### Remaining limits before staging approval

- A cross-transaction account switch away and back (ABA) can escape these separate reads. The fixed monitor and driver recheck account, but these reads are not one database transaction. A durable revision/lease is required for stronger guarantees.
- No cross-process lock, unique owner, real database concurrency proof, real process shutdown test, or Testnet proof is supplied here.
- `maxReadMs` and `maxDurationMs` check **elapsed duration after awaited operations**; neither cancels stalled IO.
- The existing fixed monitor's `quoteFor` must be server-owned; injection of a fake quote from a request is forbidden.
- Multi-position support must use a separately designed fair, account-scoped selection strategy; never silently pick the first row.

## Local checks

```bash
node --test \
  src/binance/decisionEngine/runtime/protectiveExitTrustedScopeReader.test.mjs \
  src/binance/decisionEngine/runtime/protectiveExitTrustedScopeHookAssembly.test.mjs
```

For regression also run GitHub Actions **Binance final verification** after adding the files. Those checks do not make staging a live auto-trading authorization. Rollback: delete these five newly added files; existing default-disabled research worker is unchanged.

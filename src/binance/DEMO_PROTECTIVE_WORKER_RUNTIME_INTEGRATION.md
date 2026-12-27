# Shadow Binance No.07 / Batch 09 — existing worker integration boundary

Source reviewed: `Xiaonai888/Shadow-Backend`, `main` tree `5d3262df827433d08ef4913856a5c5965c590f02`.

## File map (exactly five)

1. **REPLACE** `src/binance/demoScheduledResearchRuntime.mjs` — return primary dispatch's status to the existing scheduler lifecycle (fixes `INVALID_DISPATCH_RESULT` on successful research ticks).
2. **REPLACE** `src/binance/demoRefreshScheduledRuntime.mjs` — optional read-only hook **within** the existing authenticated, policy-refresh research host; close/revoke/drain and sanitized diagnostics; primary response unchanged.
3. **REPLACE** `src/binance/demoDatabaseWorkerEntrypointAssembly.mjs` — propagate an optional already-constructed trusted hook into the **one** existing worker runtime; no new process/scheduler.
4. **NEW** `src/binance/demoProtectiveWorkerRuntimeIntegration.test.mjs` — research lifecycle result and optional observation regression coverage.
5. **NEW** this document.

## Default and security invariants

`demoDatabaseWorkerMain.mjs` is untouched and passes no protective hook; protective monitoring therefore remains **OFF** by default. This is a real wiring path through the existing composition, not an automatic installation or an order engine. Never create the separate Batch07 `protectiveExitWorkerLifecycleComposition` while the main worker is running: it creates a second scheduler. Never pass the untrusted user request, raw job payload, provider token or a fake `scopeForTick` into the hook. A future trusted staging caller must construct a Batch06 read-only `createProtectiveExitWorkerHook` with an authorized database-bound scope provider, use default-false explicit `protectiveEnabled()` and `isolatedStaging()` predicates, and manually review the two predicates before opt-in. Both predicates plus the existing runtime's `enabled()` must be exactly true.

The authenticated primary tick MUST have status `200`, `RESEARCH_REPORT_READY`, `researchOnly:true`, `executionAllowed:false`. The observation's time must equal the server's own current scheduled slot; it does not trust request time alone. Monitoring only returns a safe diagnostic, never changes the original response, never grants execution, and never issues BUY/SELL, reservation, release, retry or network submit. `stop()` revokes the hook permanently; `close()` revokes immediately and drains both worker and hook. A hung network task may still delay graceful shutdown; this code cannot forcibly cancel it. An unverified book-ticker receipt does not prove an authenticated exchange trade.

**Not production-ready**: no automatic producer of trusted protective scopes is mounted, no actual Supabase/RPC concurrency or Binance Testnet fill is proven, no multi-process single-owner guarantee, no live execution. Keep trading flags disabled. No deployment performed.

## Test

```sh
node --test src/binance/demoProtectiveWorkerRuntimeIntegration.test.mjs src/binance/demoRefreshScheduledRuntime.test.mjs src/binance/demoScheduledResearchRuntime.test.mjs
```

Rollback: restore the three pre-Batch09 modules and delete this test and document. No schema or environment changes required.

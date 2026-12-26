# Shadow Binance No. 11 — dedicated worker lifecycle integration review

This batch fixes two concrete production-side gaps without creating another worker:

- `demoWorkerScheduleLifecycle.mjs` now preserves bounded, sanitized dispatch diagnostics. `diagnostics()` exposes `lastOutcome` and `failedTicks`, with no credentials, raw exceptions, or per-request database writes. `status()` preserves its existing shape. The scheduler still uses one existing five-minute interval, no catch-up, and no concurrent dispatch.
- `demoDatabaseWorkerMain.mjs` gives the OS signals to a single dedicated CLI owner. The internal service is wired to an isolated EventEmitter and continues to use the existing service lifecycle. Shutdown is idempotent, clears keepalive, detaches listeners, and drains `close()` once. Failure emits a stable error code and sets nonzero process exit code.

## Local checks (from repository root)

```sh
node --test src/binance/demoWorkerScheduleDiagnostics.test.mjs src/binance/demoWorkerMainShutdownIntegration.test.mjs
node --test src/binance/demoWorkerScheduledDispatch.test.mjs src/binance/demoWorkerServiceLifecycle.test.mjs src/binance/demoWorkerServiceShutdown.test.mjs src/binance/demoWorkerMain.disabled.test.mjs src/binance/demoWorkerLifecycleVerification.test.mjs src/binance/demoWorkerLifecycleFailureVerification.test.mjs
```

These checks use offline injected dependencies and the existing modules. They do not authorize worker startup, automatic trading, credential loading, release, or order submission. All environment feature flags stay off; no SQL migration is introduced.

## Pending before No. 11 production readiness

1. Verify a dedicated staging process handles *real* OS SIGTERM and SIGINT and drains a real in-flight research tick (without live execution).
2. Verify cross-process worker claims and policy expiry with actual Supabase, bounded and account-scoped. The earlier SQL structural audit is not a concurrency proof.
3. Confirm actual scheduled dispatch results are surfaced by operational diagnostics and process logs. Wire monitoring separately if needed, never per-request database writes.
4. Confirm a single dedicated worker service exists; do not mount this in the API server or run beside another scheduler.

Do not enable auto trading based on these offline tests. Binance Testnet integration belongs to the later final release gate.

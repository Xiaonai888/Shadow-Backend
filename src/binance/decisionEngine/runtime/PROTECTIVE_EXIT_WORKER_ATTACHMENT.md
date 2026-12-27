# No. 07 — Batch 06: existing worker lifecycle attachment (STAGING ONLY)

Baseline: `Xiaonai888/Shadow-Backend` main tree `36cd1c2d426f8528d9b994d329bc1ca4d438a295`.

## Exactly five new files

- `protectiveExitWorkerHook.mjs` — guarded one-shot observation from an existing worker tick.
- `protectiveExitWorkerHook.test.mjs` — scope, disabled, overlap, revoke, hostile-evidence tests.
- `protectiveExitWorkerDispatchBridge.mjs` — optional wrapper for the **existing** research dispatch; does not construct a new scheduler.
- `protectiveExitWorkerDispatchBridge.test.mjs` — primary result, drain, stop and concurrency tests.
- This document.

## Wiring contract — not auto-mounted

A trusted backend composition may create a *dedicated* `createProtectiveExitTickDriver` instance, then create `createProtectiveExitWorkerHook({driver,scopeForTick,enabled,isolatedStaging,trailingEnabled})`. Inject preexisting backend `createDemoProtectionMonitor` and `createDemoTrailingPreview` into that driver. `scopeForTick` must return the authorized, server-owned `{accountId,reservationId,symbol}`; never take this from incoming request/job arguments. Both `enabled` and `isolatedStaging` remain **false by default**. The trailing switch is read-only, not a trading authorization.

Create `createProtectiveExitWorkerDispatchBridge({dispatch,hook,enabled,isolatedStaging})`, where `dispatch` is the existing research dispatch. Its `.run(scheduledTime)` is suitable for **manual integration** as the existing `createDemoWorkerScheduleLifecycle({dispatch:...})` callback *instead of* creating another timer. Preserve the original scheduler's lifecycle and report its original `COMPLETE`, `BLOCKED`, etc. The optional protective observation runs only **after** `COMPLETE`. Call `.revoke()` when the worker stop/revoke is requested; `await .close()` during shutdown, before final process exit. `.close()` waits for in-flight asynchronous work; it does not abort network calls. Pass neither a browser request nor a live exchange submitter to this component.

**Do not mount this automatically:** no existing file has been replaced. Production scheduler remains unchanged until a separate reviewed integration. The worker service lifecycle (`demoWorkerServiceLifecycle.mjs`) remains the sole signal listener; do **not** attach SIGTERM/SIGINT here. No worker startup, timer, job queue, SQL, API route, provider call, order submit, reservation, release or automatic retry was added.

A TESTNET_BOOK_TICKER receipt is not an independently authenticated exchange event. Existing trailing previews are not verified SQL exit triggers. Even if the monitoring result reports a STOP_LOSS/TAKE_PROFIT signal, it remains `*_MANUAL_REVIEW` and **never** authorizes protectiveExitStagingBridge, protectiveExitAtomicHandoff, an order API or an emergency SELL during manual stop.

## Tests and rollback

```
node --test src/binance/decisionEngine/runtime/protectiveExitWorkerHook.test.mjs src/binance/decisionEngine/runtime/protectiveExitWorkerDispatchBridge.test.mjs
```

Isolated Node mock tests only. No real Supabase concurrency, OS signal shutdown, exchange/testnet, or full repository regression is verified by these tests. Rollback: delete these five new files. No deploy or environment flag changes.

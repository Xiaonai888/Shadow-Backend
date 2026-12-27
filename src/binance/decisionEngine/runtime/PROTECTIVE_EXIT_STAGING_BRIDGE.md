# Shadow Binance No.07 — protective exit staging bridge, Batch 01

This batch adds exactly five NEW files. It builds on the existing `protectiveExitPreview`, `createProtectiveExitReservation` and account-scoped reservation table rather than duplicating their logic. **No existing files, routes, SQL, environment variables, workers, schedulers, or trading settings change.**

## What the bridge does

1. Requires explicit `enabled() === true` **and** `isolatedStaging() === true`. Both default false.
2. Loads a trusted server-owned account-scoped snapshot, checks scope and controls, and re-evaluates fixed SL/TP with the existing read-only `protectiveExitPreview`.
3. On a trigger only, delegates to the **existing** protective reservation adapter. That adapter MUST be assembled with a separate audited server-side Binance Spot Testnet GET quote reader. The bridge's `load` callback is not proof of an exchange event timestamp.
4. After the existing atomic reservation RPC reports `EXIT_RESERVED_NOT_SUBMITTED`, reads at most two matching order-reservation rows, checks exact id/account/symbol/SELL/state/decimal quantity, and returns `EXIT_RESERVED_VERIFIED_HELD` only after the readback matches.
5. Any uncertain write, lost reply, or readback mismatch holds the process for independent recovery. It **never retries, releases, submits orders, or starts a worker**. Every result keeps `executionAllowed`, `submitAllowed`, `retryAllowed`, and `releaseAllowed` false.

## Use and limits

This is for **isolated staging only** with trusted, injected dependencies; it is deliberately NOT mounted in the Admin routes, automatic worker, or production runtime. It is **not a live/testnet execution authorization**. There is no automatic stop-loss fulfillment or guarantee of a price. Staging database reservation writes persist and can hold an exit claim. Only test with an explicitly authorized disposable staging database, or use injected mocks. Do not enable the flags on production Render.

The readback confirms the one existing reservation row but does not independently verify position fill, protective claim, ledger fees, exchange event provenance, cross-process exclusivity, authorization, or PostgreSQL transaction isolation. Those checks and a separate independent execution review remain required before a future authorized testnet submission path. Operator manual stop currently blocks protective reservation; emergency exit requires its own audited design.

## Local targeted tests

```sh
node --test src/binance/decisionEngine/runtime/protectiveExitReadbackGate.test.mjs src/binance/decisionEngine/runtime/protectiveExitStagingBridge.test.mjs
```

## Delivery paths

- `src/binance/decisionEngine/runtime/protectiveExitReadbackGate.mjs` — NEW
- `src/binance/decisionEngine/runtime/protectiveExitReadbackGate.test.mjs` — NEW
- `src/binance/decisionEngine/runtime/protectiveExitStagingBridge.mjs` — NEW
- `src/binance/decisionEngine/runtime/protectiveExitStagingBridge.test.mjs` — NEW
- `src/binance/decisionEngine/runtime/PROTECTIVE_EXIT_STAGING_BRIDGE.md` — NEW

No deployment. Add-only, no migration. No automatic order submission.

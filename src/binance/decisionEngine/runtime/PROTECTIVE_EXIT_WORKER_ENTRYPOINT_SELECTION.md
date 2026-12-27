# No. 07 — Batch 08: safe worker entrypoint selection (not yet mounted)

Baseline: `Xiaonai888/Shadow-Backend`, main tree `f1fee9dd62f55b28ce48953c326498d756219da0`.

## Exactly 5 new files
- `protectiveExitWorkerEntrypointSelector.mjs`: one-time explicit choice between the existing research-only runtime and a separately assembled isolated protective staging runtime; cannot create both.
- `protectiveExitWorkerEntrypointSelector.test.mjs`: single selection, default fallback, denied unsafe configuration and exceptions.
- `protectiveExitWorkerEntrypointVerifier.mjs`: strict read-only compatibility and capability check for candidate owner/hook/monitor/entrypoint; does not approve running.
- `protectiveExitWorkerEntrypointVerifier.test.mjs`: default denial, missing dependencies, unsafe diagnostics and accidental execution capabilities.
- This document.

## Existing entrypoint and integration requirements

The real process starts in `demoDatabaseWorkerMain.mjs` -> `demoDatabaseWorkerEntrypointAssembly.mjs` -> `demoDatabaseWorkerEntrypoint.mjs`, which delegates to `assembleDemoDatabasePolicyRuntime` and `createDemoWorkerProcessOwner`. The existing worker scheduler is inside the research runtime; `demoWorkerProcessOwner` manages its life cycle. **Do not create `protectiveExitWorkerLifecycleComposition` beside this real worker**, or two schedules may be active. The selector is deliberately additive and not imported by production. A later carefully reviewed **Replace** of `demoDatabaseWorkerEntrypointAssembly.mjs` may choose one and only one configured runtime assembly. That later work must examine `demoAsyncPolicyRuntime`, its policy gates, and thread a trusted backend scope provider through existing monitoring, preserve the read-only existing research dispatch and diagnostics, and prove process ownership; do not bypass the normal ledger-based policy verification.

`protectiveExitWorkerEntrypointSelector` is NOT an order or process executor. Its three callbacks all must return literal true to even select an alternate **read-only staging** assembly. It falls back to the original research runtime if the switches are off, but it **does not** fall back after an alternate assembly failure (which would risk a second scheduler). Even a successful `verifyProtectiveExitWorkerEntrypoint` only reports `MANUAL_WIRING_REVIEW_REQUIRED`; it is not proof of production wiring, OS signals, DB concurrency or testnet fills.

Current protected fixed/trailing quote sources remain server-receipt previews, not independent authenticated market events. Never feed them to `binance_bot_reserve_protective_exit`, submission, trade or cancellation. This batch includes **no** SQL, trading flags, process listeners, scheduler, HTTP route or deployment. All switches default off. No live trading.

## Test
```
node --test src/binance/decisionEngine/runtime/protectiveExitWorkerEntrypointSelector.test.mjs src/binance/decisionEngine/runtime/protectiveExitWorkerEntrypointVerifier.test.mjs
```

Rollback: delete these five new files. Do not replace any existing file in Batch 08. The actual entrypoint has not been modified and must be explicitly reviewed before future wiring.

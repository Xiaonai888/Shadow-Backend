# No. 07 — Batch 07: One existing worker lifecycle (STAGING ONLY)

Baseline: Xiaonai888/Shadow-Backend `main`, tree `0580588693fde39a404ce488681c41b79e7496ab`.

Exactly five **new** files: lifecycle composition module and test, read-only drain auditor and test, this document. No edits to existing files, no migrations, routes, flags, app boot, scheduling changes or deployment.

## Integration requirement

Use `createProtectiveExitWorkerLifecycleComposition` only as the **sole construction** of the already existing, isolated research scheduler/service if a future approved manual staging integration replaces that construction. NEVER instantiate this alongside a running `demoWorkerScheduleLifecycle`: that would create two schedulers. No production module imports it today. It wraps the repo's existing `createDemoWorkerScheduleLifecycle`, `createDemoWorkerServiceLifecycle`, `demoWorkerSchedulePolicy.scheduledSlot`, and Batch 06 `createProtectiveExitWorkerDispatchBridge`. The research `dispatch` remains primary. The protective `hook.observe` can only follow a `COMPLETE` result and cannot affect primary result. Its existing Hook must use a trusted backend scope provider, not request fields.

Two trusted server-side authorization predicates `enabled()` and `isolatedStaging()` must both be true to start or observe. Both default false. The schedule interval remains the project's existing 300000 ms. The process signal listener is owned exclusively by the original service lifecycle. On SIGINT/SIGTERM it revokes the hook, stops the scheduler and awaits the pending research work; the in-flight network call is not aborted. Restart of the same instance is disallowed. A lost response, old tick or failed audit never authorizes exchange submission, reservation, release, retry or a protective SELL. This batch is for **observation only**, not runtime trading.

The composition is **not** wired to production. The existing production/default-disabled service stays unchanged. In particular, a TESTNET_BOOK_TICKER server-receipt is not an authenticated exchange tick; trailing previews cannot authorize SQL 107 protective reservation. Manual stop also must not authorize an emergency trade.

`assessProtectiveExitWorkerDrain(service.diagnostics())` checks sanitized in-memory status and counters *after* `await service.close()`. It is not proof of cross-process ownership, database locks, Testnet fills or actual OS restart. Inspect its status before considering manual staging readiness. It never returns `executionAllowed:true`.

## Test

```bash
node --test src/binance/decisionEngine/runtime/protectiveExitWorkerLifecycleComposition.test.mjs src/binance/decisionEngine/runtime/protectiveExitWorkerDrainAudit.test.mjs
```

The package is additive. Rollback: remove these five files. Node test fixtures use fake timers and simulated signals. Do not set trading flags or deploy this integration.

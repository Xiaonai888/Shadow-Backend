# No. 07 — Batch 05: bounded research-only protective tick

Repository: Xiaonai888/Shadow-Backend. Baseline `main` tree SHA `dae1f9a0d82e5c9e240a962ac7d93470c5fa091e`.

## Contents — exactly 5 additive files

- `protectiveExitTickBoundary.mjs`: pure, fail-closed receipt classification.
- `protectiveExitTickBoundary.test.mjs`: threshold/evidence/scope tests.
- `protectiveExitTickDriver.mjs`: bounded, single-flight, explicitly invoked monitor adapter.
- `protectiveExitTickDriver.test.mjs`: failure, shutdown and concurrency tests.
- `PROTECTIVE_EXIT_TICK_BOUNDARY.md`: staging and rollback contract.

## Integration contract

The driver is **not automatically mounted**. A future existing worker integration can
call `inspect({accountId,reservationId,symbol},{trailingEnabled})` for a single
read-only tick if authorized by trusted server switches. Inject existing
`createDemoProtectionMonitor` (fixed) and `createDemoTrailingPreview` (trailing)
objects as `fixed` and `trailing`. Inject server-owned `activeAccount()` and
opt-in `enabled()` / `isolatedStaging()` flags. Do **not** use request-controlled
flags for authorization. No new interval, queue, scheduler, database write, or
Binance order submission is introduced.

This adapter never invokes `protectiveExitStagingBridge`, `protectiveExitAtomicHandoff`,
SQL 107/118, or any order API. It cannot be used to authorize reservation.
The existing TESTNET_BOOK_TICKER quote is a server-receipt timestamp, not
an independently authenticated exchange event. Research previews are **never**
converted to verified quotes. Trailing Stop preview is not a durable SQL
trigger. It must stay manual-review only until independent quote provenance,
atomic trailing threshold and operational stop/exit safety are designed and
verified. A manual stop should not silently authorize an emergency exit.

On a stop while an await is in flight, the driver returns a denied status
after the await resolves and refuses further calls. It does not cancel an
in-flight network request; the existing worker must manage that boundary.
`maxDurationMs` enforces a completion check; it is **not** a network timeout.

## Test

From repository root:

```bash
node --test src/binance/decisionEngine/runtime/protectiveExitTickBoundary.test.mjs src/binance/decisionEngine/runtime/protectiveExitTickDriver.test.mjs
```

No SQL, production wiring, runtime feature flags, or deploy. Rollback: remove
these five new files only. This batch is not completion of automatic SL/TP.

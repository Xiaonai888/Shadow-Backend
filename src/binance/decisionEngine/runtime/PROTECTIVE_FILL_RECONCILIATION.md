# Batch 100 — Protective Fill Evidence, read-only

Baseline: `Xiaonai888/Shadow-Backend` main tree `99b005ac1ae76c26908b37ec30a11ead05d3f596`.

## Installation
Add all five files in this ZIP to `src/binance/decisionEngine/runtime/`. No existing files are changed. No SQL, routes, workers, scheduler, environment variables, network clients, order submissions, or feature flags are added.

This batch builds a read-only *evidence preview*, NOT a true ARMED protective lifecycle. It reuses the existing `binance_bot_verify_position_order` RPC and reads at most four scoped rows per explicit invocation. It requires the existing `binance_bot_protective_drafts`, `binance_bot_order_reservations`, `binance_bot_fill_summaries`, `binance_bot_positions` and position verification SQL. No automatic polling or retry is introduced.

Fail-closed requirements: exact account and symbol, BUY-only reconciled reservation, fully FILLED order, independent DB ledger verification, bounded unique trade IDs, current ledger trade ID included in verified fill IDs, valid market, exact decimals and conservative net position bound. Partial fills, unknown orders, database errors and conflicting evidence return a non-executable status.

A positive result is **FILL_EVIDENCE_PREVIEW_ONLY**. This result is **never** permission to arm protection, release an order or sell. The ledger can contain pre-existing holdings. An account-wide exact position provenance check, durable status transitions, partial fill management, runtime stop handling, tested SELL reservation and exchange reconciliation are still prerequisites. Do not use these preview results to authorize trading.

## Test
`node --test src/binance/decisionEngine/runtime/protectiveFillEvidence.test.mjs src/binance/decisionEngine/runtime/protectiveReconciliationReader.test.mjs`

These isolated tests use a mocked database and do not substitute for staging SQL or full regression. Retain both trading and execution flags disabled. Rollback: remove the five new files; no database migrations are introduced.

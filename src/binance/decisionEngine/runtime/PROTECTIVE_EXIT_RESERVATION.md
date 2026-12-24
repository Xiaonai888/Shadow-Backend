# Batch 107 — Atomic protective SELL reservation, STAGING ONLY

Exactly five additive files; no existing file edits. Baseline GitHub tree `89a491518ea08d240ad2b07acad197420abea035`.

## Scope

Creates a one-shot protective SELL reservation under the **existing** global reservation lock `690063` and position ledger lock `730071`. It verifies the bound position revision, source BUY order ledger, current owned quantity, trigger threshold, 15-second bounded quote observation timestamp, existing active account, demo control and daily loss; it atomically creates an unresolved SELL reservation and an immutable exit claim. A prior exit claim prevents the same entry from being resold, even after that exit reservation is marked reconciled.

It is *not* a stop-loss or take-profit execution engine. The adapter returns `executionAllowed:false`, makes one RPC call, and never submits an exchange order, runs a worker or changes HTTP routes. Do not expose this adapter to Admin/browser requests or wire it into `demoTradingRuntime` yet. There is no independently authenticated exchange quote evidence inside the RPC: `p_observed_bid` and `p_quote_at` remain caller claims, despite the timestamp freshness check. Source freshness must be established by an audited backend path before live testnet use. This SQL is explicitly not a completed safe execution gate. The existing demo guarded risk function also requires demo controls enabled; during manual stop or daily-loss breach it refuses exits. Emergency exits must receive separate audited handling.

## Required staged tests before integration

1. Apply only on isolated staging with dependent migrations `069`, `073`, `074`, `085`, `086`, `098`, `099`, `101` present and verified.
2. Run `sql/107_verify_demo_protective_exit_reservation.sql` and require every check to be true.
3. Functional rollback tests: reserve failure / duplicate entry claim / concurrent dual SELL / wrong active account / stale trade revision / partial fill / base-asset commissions / daily loss / manual stop / quote threshold. Verify a rejected request never leaves a reservation or claim.
4. Check the source fill verifier's real summary shape, trigger-price freshness, and order recovery / unknown reconciliation before connecting to execution.
5. Run `node --test src/binance/decisionEngine/runtime/protectiveExitReservation.test.mjs`; isolated mock tests are not PostgreSQL integration tests.

## Rollback

Before staging migration, remove these five new files. After staging migration, review new RPC/table dependencies before dropping any objects; do not run destructive rollback against production.

## Risk note

The existing reservation model has global one-unresolved-order protection but does not include atomic quote freshness or signed trigger attestation. Thus this function must stay disconnected from automatic submission. No production deploy or trading flags should be enabled from Batch 107.

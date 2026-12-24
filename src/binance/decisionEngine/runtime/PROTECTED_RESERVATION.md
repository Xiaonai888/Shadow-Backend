# Batch 99 — Atomic Spot Demo reservation + unarmed protective draft

Baseline: `main` commit `a8c2ce469bb3fe0876e64c3c630a3970ca3ccd1c`.

## Scope

One **new** scoped `SECURITY DEFINER` SQL RPC; existing `binance_bot_reserve_demo_guarded` is reused unchanged, preserving the global advisory transaction lock, active-account check, demo risk state, and unresolved-order uniqueness. The function inserts an **unarmed** protective draft in the **same** PostgreSQL transaction as a BUY reservation, so a failing draft insert rolls back the reservation. No new scheduler, exchange call, retry mechanism, browser API, or backend route is added. Existing runtime remains unchanged, not wired to this adapter, and OFF by default.

The privileged SQL function must be owned by the trusted migration owner and callable **only by service_role**. Direct table `INSERT` remains prohibited to service_role. Do not grant anonymous/authenticated roles access. API consumers never call this RPC. SQL 098 must have been installed before SQL 099.

## Staging-only sequence

1. Review baseline SQL 069, 073, 085, 086 and 098. Verify the database schema is current.
2. Run `sql/099_protected_demo_reservation.sql` only in an isolated/staging Supabase database.
3. Run the read-only `sql/099_verify_protected_demo_reservation.sql` and require all `true` results.
4. Separately verify a normal BUY with a synthetic isolated account, repeated decision ID, conflicting account, stale/disabled risk state and a deliberately failed draft insert. Confirm no orphaned reservation, no duplicate and no authorization for execution.
5. Run `node --test src/binance/decisionEngine/runtime/protectedDemoReservation.test.mjs` and relevant existing tests.

## Intentionally not completed

This batch is a narrow atomic persistence foundation. **No code is allowed to submit orders on the strength of this draft.** This work does NOT implement fill-to-protection binding, partial fills, durable `ARMED` status, SELL exit order safety, stop/take-profit execution, market scanner or worker integration. Do not wire `reserve()` into `demoTradingRuntime` yet. The manual stop/position reconciliation and exchange testnet execution flow require full review and independent tests before integration. Do not deploy or enable trading flags.

## Rollback

Before staging SQL: delete these five new files. After SQL deployment, use a separately reviewed migration to drop the **new RPC only**, preserving existing reservations and drafts. Never delete real positions or orders as a rollback shortcut.

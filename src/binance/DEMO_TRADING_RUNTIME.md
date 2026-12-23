# Batch 87 — Central Spot Demo Trading Runtime

## Scope

Adds one on-demand internal composition of existing Batch 82–86 modules. It does **not** modify the HTTP router, worker, scheduler, SQL, or any existing execution primitive. Nothing invokes `run()` automatically. This code only targets `https://testnet.binance.vision` in the existing adapters. Never pass frontend/body-derived decisions to `run()`.

## Dependencies and sequence

1. Require two independent server-side gates (`enabled` and `executionEnabled`). Both default to false. **Do not turn either on until staging review and approval.**
2. Check that decision's account is active; validate deterministic intent.
3. Read account-scoped policy and trusted market, balance and recorded position data; enforce price freshness, tick/step/min-notional, position, balance and exposure checks using `guardedDemoExecution`.
4. Load credentials from encrypted account vault; use `createOrderSafety` with `createDemoAtomicStore`, which calls the service-role-only `binance_bot_reserve_demo_guarded` RPC from SQL 086. The global pending-order reservation lock remains authoritative.
5. Immediately before submission, recheck both gates, active account, and database stop/loss state. The reservation itself causes `pending=true` and is intentionally NOT interpreted as an additional pending order at this step.
6. Send at most one signed Binance Spot Testnet MARKET request with `newClientOrderId` equal to the deterministic reservation ID. Never retry an ambiguous timeout or 5xx.
7. Mark the order UNKNOWN for later explicit reconciliation. If this fails, the original RESERVED state remains unresolved. Do not release, resubmit, or change account while pending.

## Important limitations

- **No route or worker integration** in this batch. No actual demo order has been submitted or reconciled by this deliverable.
- The final pre-submit control check cannot be atomic with an external Binance request. A stop issued after submission begins cannot cancel that order.
- Daily loss covers recorded, realized USDT P&L; it does not cover unrealized losses, slippage, or externally opened positions.
- SQL 085/086 need actual staging verification. No new SQL is provided.
- The current response preserves `executionAllowed:false` even for an ACKNOWLEDGED result; this is existing API behavior and not proof no exchange submission happened. Consumers must inspect `status` and the pending reconciliation state.
- The `demoRiskSnapshot` limits to 15-second snapshots, the market-rules cache is 15 minutes/20 symbols, and all market/balance reads are on-demand. There is no polling added.
- Production wiring must provide `policyFor` from a trusted server config and keep explicit owner/passkey controls separate. `createDemoTradingPolicy` is an account-bound helper, not an authorization mechanism.
- Before enabling execution, verify Testnet credentials, account selection, stop race, insufficient balance, partial fills, unknown orders, SQL service role permissions, non-owner denial, worker idempotency, and staging reconciliation. Verify Admin consumers before exposing routes.

## Rollback / isolation

Delete the five files in Batch 87. No previous files or schemas are changed. Baseline tree SHA before this batch: `9caab524422f2ee8aa5e12c35dc61293af89236f`. Never deploy this solely based on unit tests.

# Shadow Binance No. 07 — Protective Exit Recovery Handoff (Batch 02)

Baseline: GitHub main tree `acbedba01bf34255240e2a265e12879ca0c6c57f`.
Exactly five NEW files at the repository-root path `src/binance/decisionEngine/runtime/`. No replacement files, migrations, HTTP routes, schedulers, flags or deployment.

## Existing components reused

- SQL 107: `binance_bot_protective_exit_claims` and atomic exit claim/reservation.
- SQL 113: `binance_bot_finalize_protective_exit`, for verified SELL accounting.
- SQL 118: `binance_bot_release_and_continue_protective`, atomically releasing the verified order and continuing the protective lifecycle under existing locks.
- `positionOrderVerifier.mjs`: existing independent `binance_bot_verify_position_order` RPC.

`protectiveExitRecoveryPreflight.mjs` performs at most two scoped SELECTs and one bounded ledger-verifier RPC. It refuses missing/duplicate claims, mismatched account/symbol/exit IDs, non-SELL or non-RECONCILED reservations and inexact quantities. SQL `numeric` quantities must remain strings, not JSON numbers. A successful preflight is **not** atomic and never authorizes order submission or claim release by itself.

`protectiveExitAtomicHandoff.mjs` makes one explicit staging-only call to SQL 118 after independent server-controlled switches `enabled`, `isolatedStaging` and `approved(account-bound scope)` pass *before and after* preflight. All default false. The instance holds after any RPC attempt, including timeout/error, and cannot retry automatically. Success only reports `ATOMIC_CONTINUATION_REPORTED_AUDIT_REQUIRED`; independently inspect final ledger, exit claim/history, remaining position, and protective revision before considering complete.

## Important installation issue found in GitHub

Batch 01 was uploaded under the WRONG doubled path:
`src/binance/src/binance/decisionEngine/runtime/`.
The correct repository-root path is:
`src/binance/decisionEngine/runtime/`.
Move the five Batch 01 files into the correct path before running Batch 01 tests or wiring the two batches together. The ZIP for this Batch 02 uses the correct path. Do not copy another `src/binance` folder inside an already-open `src/binance` folder.

## Safety boundaries

- Neither file is mounted or scheduled. No exchange order submission, credentials, polling, retry, or worker start.
- No API should accept caller-owned evidence or operator authorization. Only trusted server-side controls may enable the handoff.
- SQL 107, 113, 118 staging migrations and their verification SQL must all pass independently before any mutation test. Existing SQL 118 may return true for unprotected orders, which is why the preflight requires an exact protective claim.
- Manual stop/recovery semantics and staged cross-process PostgreSQL concurrency still require separate integration tests. Never enable live funds, automatic worker execution, or production deployment based on these unit tests.

## Local tests

```sh
node --test src/binance/decisionEngine/runtime/protectiveExitRecoveryPreflight.test.mjs src/binance/decisionEngine/runtime/protectiveExitAtomicHandoff.test.mjs
```

The tests use mocked SQL/RPC, not real Supabase/Binance. Only ZIP installation and local tests are delivered; no GitHub commits or production changes are made.

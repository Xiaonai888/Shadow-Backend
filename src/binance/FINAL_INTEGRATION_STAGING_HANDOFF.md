# Shadow Binance No. 12 — final integration handoff (read-only Batch 01)

## Verified scope and limitations

As of the inspected `main` history, `Binance final verification` run 51979889124 passed 1,131/1,131 tests from 234 test files (commit `c74601551bda5838b529b2a6472fb3e751d6de9d`). This confirms OFFLINE tests, not production, PostgreSQL concurrency, Testnet, independent worker ownership, enabled recovery or credentials.

Previous operator SQL screenshots/CSV reported SQL 081 runtime and SQL 079 order guards passing; these are catalog / permission checks, not execution tests.

This batch adds an optional **operator-asserted status report**. It does not independently query SQL, GitHub, Binance, account data or logs. It does not attest to evidence authenticity. No routes, workers, scheduler, SQL migrations, settings, or trading logic are added. It **cannot** make productionReady or executionAllowed true, even with every box marked true.

## Commands

```bash
node --test src/binance/finalIntegrationReadiness.test.mjs src/binance/finalIntegrationStatusCli.test.mjs
node src/binance/finalIntegrationStatusCli.mjs
# Optional local operator evidence (NEVER use live keys or credentials):
node src/binance/finalIntegrationStatusCli.mjs ./operator-evidence.json
```

The optional JSON file supports three objects: `offlineEvidence`, `stagingEvidence`, `testnetEvidence`, each with **exact `true`** for checks genuinely observed. This is an operator's checklist, never a verified security proof. The CLI reads the environment independently and does not accept flags or passwords from JSON. It emits missing check names only, no raw secrets. An empty report correctly returns `OFFLINE_EVIDENCE_PENDING`.

## Staging verification still required (isolated, no real funds)

1. Confirm owner login and fresh Passkey unlock, account list/selection, status, non-owner and invalid grant rejection, safe-mode fail-closed, rate-limit 429 and no credentials in logs.
2. Run dedicated research worker with explicit authorization only in isolated staging; verify SIGTERM/SIGINT drain, cross-process SQL claim exclusivity, policy expiry and that only one worker owns a tick. Restore all feature flags to `false` after staging.
3. Verify protected reservation / risk readback with real PostgreSQL **separate connections** and race testing; demonstrate only one winning reservation under concurrent requests, before enabling any order execution.
4. Verify exact-once recovery of a known Testnet pending reservation: strict order identity and full quantity, fill/position/fees, atomic protective release and unknown/timeout idempotency. No live accounts. Do not attempt a POST retry of ambiguous orders.
5. Testnet public market data, account-scoped read-only credential access and Testnet recovery must be performed in an allowed environment; GitHub-hosted runners previously received HTTP 451 for some public market calls.

Keep `SHADOW_BINANCE_WORKER_ENABLED=false`, `SHADOW_BINANCE_DEMO_ENABLED=false`, `SHADOW_BINANCE_SCHEDULE_ENABLED=false`, `SHADOW_BINANCE_PROCESS_OWNER_ENABLED=false`, and `SHADOW_BINANCE_RECOVERY_ENABLED=false` outside isolated authorized staging. Do not mount any execution runtime or interpret `MANUAL_SECURITY_REVIEW_REQUIRED` as release approval.

## Delivery: exactly five NEW files

- `src/binance/finalIntegrationReadiness.mjs`
- `src/binance/finalIntegrationReadiness.test.mjs`
- `src/binance/finalIntegrationStatusCli.mjs`
- `src/binance/finalIntegrationStatusCli.test.mjs`
- `src/binance/FINAL_INTEGRATION_STAGING_HANDOFF.md`

No files are replaced, no live runtime behavior is changed, and there is no deployment.

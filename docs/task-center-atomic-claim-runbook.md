# Task Center — Manual Mission Atomic Claim (Batch 44)

## Files / sequence
1. NEW `src/sql/task_center_manual_claim_atomic_v1.sql` — run in Supabase SQL editor as an authorized administrator.
2. NEW `scripts/applyTaskCenterManualClaimAtomic.mjs` — run `node scripts/applyTaskCenterManualClaimAtomic.mjs` in repository root. **This patches the existing `src/controllers/tasks.controller.js` in place.** It does not overwrite unrelated code.
3. NEW `tests/taskCenterManualClaimAtomicPatch.test.mjs` — unit test for patch.
4. NEW `tests/taskCenterManualClaimSqlContract.test.mjs` — static SQL contract checks.
5. NEW this runbook.

Verify: `node --check src/controllers/tasks.controller.js` and `node --test tests/taskCenterManualClaim*.test.mjs`.
Review `git diff -- src/controllers/tasks.controller.js` before committing and deploying.

## Before / after
Old: manual mission claim reads progress/wallet, updates wallet, updates claimed_at, inserts history in separate API requests. A concurrent claim or a mid-sequence error can leave inconsistent data.
New: one Postgres RPC locks progress; checks today's completion and claimed_at; increments wallet; stamps claimed_at; inserts history in **one database transaction**. Duplicate claim cannot credit a second time after first commit. This reduces the claim's three writes to one RPC request. Initial wallet existence is still checked separately.

This only covers **manual mission claims**. Smart Auto already uses a separate transaction RPC; Reading Reward, Check-in and Chest still require their own atomicity review.

## Limitations
- Static tests are not live Supabase tests; verify SQL against real schema with a non-production/test account first.
- Existing in-flight requests running the previous backend can still race before all instances deploy; deploy after migration.
- Post-commit mission list refresh can still error even after a successful claim; retry should report already claimed rather than pay twice.
- Do not deploy the controller patch before installing the SQL function.

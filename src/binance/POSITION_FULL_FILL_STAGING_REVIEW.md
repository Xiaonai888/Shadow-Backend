# Shadow Binance 09 — SQL 140 + bounded staging review (Batch 01)

## Existing files reused (unchanged)
- `sql/139_harden_position_full_fill_verifier.sql` (migration)
- `sql/140_verify_position_full_fill_READ_ONLY.sql` (post-migration, real Supabase SQL Editor)
- `src/binance/positionFullFillStagingReadback.mjs` (service-role read-only DB/RPC)
- `src/binance/positionFullFillStagingBatch.mjs` (bounded 1–10 account-scoped reservations)

These five **new** files add an explicit, optional, fail-closed manual review adapter and offline tests. No production routes, jobs, scheduling, database writes, or trades are added.

## Use and limitations
1. Keep trading, automatic execution and protective releases **OFF**.
2. An authenticated trusted operator verifies the account owner *outside* this module. Never expose service-role credentials to a browser.
3. If not installed, run SQL 139 **only after** its prerequisite SQL is present. Run existing SQL 140 in the actual Supabase SQL Editor and inspect its one-row output. Confirm all checks and identify any nonzero historical exceptions. Do not delete or overwrite position data.
4. On the backend only, construct the existing bounded staging batch with an injected service-role client and explicit manual `enabled` callback. Its SQL verifier remains authoritative. Pass that batch and the exact SQL 140 result row to `createPositionFullFillStagingReview`. Its caller must validate data provenance; the module cannot authenticate a pasted report.
5. Results marked `STAGING_EVIDENCE_REVIEWED_READ_ONLY` are **for human diagnostics only**, never permission to release a reservation, submit a market order, or start a worker.
6. Run `node --test src/binance/positionFullFillSql140Review.test.mjs src/binance/positionFullFillStagingReview.test.mjs` from repository root.

### Example (manual, trusted backend context only)

```js
import {createPositionFullFillStagingBatch} from './src/binance/positionFullFillStagingBatch.mjs';
import {createPositionFullFillStagingReview} from './src/binance/positionFullFillStagingReview.mjs';
const enabled = () => false; // must be explicitly enabled ONLY in approved staging review
const batch = createPositionFullFillStagingBatch({client: serviceRoleClient, enabled});
const review = createPositionFullFillStagingReview({batch, enabled});
// const report = await review({accountId, reservationIds, sql140Rows});
```

No production wiring or database changes are required by these files. Current offline unit tests cannot prove actual SQL 139 installation, authentic Supabase output, account authorization or external Binance Testnet behavior. All release permissions remain false, even when all diagnostics pass.

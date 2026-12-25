# Shadow Binance: Position & Fill Accounting — closure batch

Scope: Binance **Spot Testnet only**. Neither of these SQL files submits an order, starts
an autonomous worker, enables trading, or modifies positions or fill events.

## Why 139 is necessary

The original SQL 074 verifier accepted terminal statuses including `CANCELED`,
`EXPIRED`, and `REJECTED` provided their recorded trade amounts matched their
summary. However SQL 075 releases a reservation based on that verifier and the
079 release trigger calls the same verifier. SQL 118's atomic protective recovery
also delegates to SQL 075. Thus a service-role caller could potentially release
a terminal partial fill directly, despite the Node recovery gate forbidding it.

SQL **139** replaces the existing SQL verifier, keeping its exact signature and
privileges, and requires `FILLED`, nonzero trade evidence, and the sum of executed
trade quantities to equal the **original reserved order quantity**. It also
checks all matching event fields, totals and fees. This is intentionally stricter
than the original SQL 074: an already-reconciled historical partial fill may
still exist, but future attempts cannot pass the new verifier.

## Run order

1. Keep demo order execution, automatic trading, and protective release flags OFF.
2. In Supabase **SQL Editor**, run `sql/139_harden_position_full_fill_verifier.sql`
   once. It is transactional and requires the existing ledger tables/functions.
3. Run `sql/140_verify_position_full_fill_READ_ONLY.sql`.
4. The expected result is `installed=true`, `anon_execute=false`,
   `authenticated_execute=false`, `service_execute=true`, `partial_accepted=0`
   and `audit_passed=true`.
5. If `historical_partial_releases` or `full_fill_reservation_mismatches` is
   nonzero, **do not enable trading or release any reservation**; investigate
   the affected historical rows separately. Do not delete or overwrite ledger data.
6. Run the new tests with:
   `node --test src/binance/positionFullFillAudit.test.mjs`
   and then existing `node --test src/binance/positionLedger.test.mjs
   src/binance/sharedRecovery.test.mjs` in a working backend checkout.

## Limits of the verification

The JavaScript auditor is pure **offline read-only** checking and deliberately
never grants release permission. The SQL Editor output must be checked against
an actual Supabase instance; offline Node tests do **not** prove SQL migration
execution or real Testnet success. Existing event ingestion is still limited to
20 trades per recovery attempt and third-asset fees still fail closed. Real
Testnet testing and a pass of the current GitHub Actions suite are required
before calling Position & Fill Accounting fully complete.

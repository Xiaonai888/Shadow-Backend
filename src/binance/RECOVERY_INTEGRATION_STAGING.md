# Recovery integration checks
Run `node --test src/binance/recoveryIntegration*.test.mjs` from repository root. These tests use simulated dependencies; they do not verify Supabase or Binance Testnet. No scheduler or trading authorization is added.

Before staging acceptance, use a dedicated Testnet account and verify an existing fully filled reservation: accounting, ingestion, ledger verification, atomic release, and repeated recovery without duplicate events. For incomplete fills or unavailable evidence, retain the reservation. Verify SQL 118 before enabling atomic protective continuation. Keep execution disabled throughout recovery testing.

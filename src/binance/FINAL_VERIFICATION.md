# Spot Demo verification gate

1. Keep SHADOW_BINANCE_RECOVERY_ENABLED=false. Do not enable order execution.
2. Run SQL 081_verify_binance_runtime.sql and existing 079_verify_order_security_guards.sql. Every row must pass. These are catalog checks, not behavioral tests.
3. Run GitHub Actions > Binance final verification > Run workflow on main. No secrets or database calls required by this offline suite.
4. On isolated staging verify owner login, unlock, account list, active selection, status, and rejected non-owner/invalid grant. Verify recovery disabled, safe-mode rejection and HTTP 429 on excessive requests. Do not send credentials to logs.
5. Only with owner approval and isolated Spot Testnet data, enable recovery and verify a known pending reservation reconciles exactly once. Check fill, position and release state. Never use live funds.
6. Keep automatic trading disabled: this batch verifies recovery, not order execution or trading strategy.

Rollback: remove the three new files; no runtime or database mutations are introduced by this batch. Existing workflows remain unchanged.

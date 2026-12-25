# Dedicated worker lifecycle verification
Run from repository root:

```sh
node --test src/binance/demoWorkerMain.disabled.test.mjs src/binance/demoWorkerLifecycleVerification.test.mjs src/binance/demoWorkerLifecycleFailureVerification.test.mjs
```

CLI tests run with isolated environment and no credentials. Lifecycle tests use actual launcher/startup/owner/service modules with a fake runtime and signal emitter. No Supabase or Binance calls. These tests do not prove scheduled policy refresh, database integration, cross-process claims or actual OS signal shutdown of an enabled worker. Keep all flags disabled until those are verified in staging. No production deployment or SQL required.

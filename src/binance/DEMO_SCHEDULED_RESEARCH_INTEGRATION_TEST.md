# Scheduled research integration verification

This batch adds offline tests, not a new production worker. It exercises the existing scheduled assembly, real authentication, durable-claim adapter, account evidence reader, scanner, safe response and shutdown logic. The fixture injects fake clock, timers, Supabase client, vault and Binance GET responses. It is not an exchange or database load test. Never import the fixture in production.

Baseline main: ad13c06cb73a40075f45ad4c45d6470a05ca15eb.

Run from repository root:

    node --test src/binance/demoScheduledResearchIntegration.test.mjs src/binance/demoScheduledResearchFailure.integration.test.mjs src/binance/demoScheduledResearchShutdown.integration.test.mjs

No new HTTP route, migration, dependencies, credential files or environment configuration. Existing HTTP handshake remains unchanged. Existing durable claim must still be verified against deployed RPC in staging.

Remaining integration gates: authoritative server-owned policy and account/stop provider; actual database role and concurrent claim verification; verified single scheduler owner; server startup/shutdown wiring; staging resource measurements. The scheduler flags remain off and live trading is not enabled. Scheduler shutdown drains its own current tick but does not close the separately exposed HTTP host. The existing dispatcher compresses some host failure states to NOT_COMPLETED, so this is not detailed operational observability.

Rollback: remove these five new verification files. No existing production file changes.

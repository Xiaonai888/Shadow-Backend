# Risk runtime regression checks

These four new test modules exercise existing risk scope, independent gates, reservation evidence RPC contract, and assembly fail-closed behavior. They do not enable trading or modify SQL.

Run from repository root:

```sh
node --test src/binance/demoRiskRuntimeScope.regression.test.mjs src/binance/demoRiskRuntimeSubmission.regression.test.mjs src/binance/demoRiskReservedEvidence.regression.test.mjs src/binance/demoRiskRuntimeAssembly.regression.test.mjs
```

These are mocked regression tests, not proof of atomic database enforcement or exchange execution. Production runtime wiring, atomic reservation enforcement and real database integration remain required. Keep execution disabled until verified.

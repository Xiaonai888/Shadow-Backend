# Demo risk runtime assembly

Additive adapter for existing final review and reserved evidence gate. Default disabled. No exchange submission or database mutation. Wire beforeReservation before durable reservation and beforeSubmission after reservation, immediately before submission, in the existing runtime. A false result must prevent submission; retain any durable reservation for reconciliation. These checks do not replace atomic database limits or protected reservation. Existing evidence readers must return complete trusted evidence; do not override completeness. Keep production execution disabled until transaction and integration tests pass. The adapter is not yet wired into the existing runtime.

Test: `node --test src/binance/demoRiskRuntimeChecks.test.mjs`.

# Recovery preflight review
Two offline diagnostics cover exact exchange identity and mandatory original/reserved/executed quantity equality. They do not replace recoveryEvidenceGate, SQL 139, ledger verification or atomic release. They are not wired into runtime in this batch. A later integration must preserve the existing fail-closed behavior, including rejecting unsafe numeric IDs; a string ID match does not imply downstream support. Missing exchange evidence remains held. No network retry, scheduler, database read/write or order submission is added.

Run from repository root:

    node --test src/binance/recoveryIdentityPreflight.test.mjs src/binance/recoveryFullQuantityPreflight.test.mjs

Tests are offline fixtures only. Existing recovery integration tests and SQL 118 still need verification before staging acceptance.

# Shadow Binance section 8 — Offline execution boundary, Batch 02

This five-file batch adds **read-only offline inspection** of a persisted unresolved claim. It adds no order submission, no retry, no release, no SQL, no new database writes, no route, no worker, and no production integration. It is **not** a distributed claim/lock implementation and cannot resolve cross-process safety on its own.

The existing SQL reservation unique index and account security remain the authoritative controls. The inspector requires a trusted readClaim implementation, checks account/order/symbol/side against an unresolved record, and holds every result as non-executable. Database errors and missing records cannot authorize another order.

From the repository root run:

```sh
node --test src/binance/demoExecutionOfflineBoundary.test.mjs
```

The `readClaim` dependency must be wired only after a separate security review. Never feed this interface unauthenticated HTTP body data. Remain default-disabled. For production/testnet usage, separately prove atomic DB fencing, ownership, idempotency, credentials, fill reconciliation and lifecycle handling. Roll back by deleting these five files; they have no side effects unless explicitly imported.

# Batch 105 — on-demand research preview assembly (not deployment-ready)

This isolated batch adds exactly **two modules, two tests, and this integration contract**. All are new. It changes no existing code or database schema, starts no process, registers no route, creates no scheduler, and cannot create orders. All gates default to off.

## Existing source contracts

- `researchRuntimeAssembly.mjs` composes the existing `marketScanner.mjs` and `researchScanPreviewBridge.mjs`. The backend integration point supplies `dataFor` (existing testnet `createMarketDataAdapter()`), `marketFor` (existing `MarketState` factory), `researchFor` (existing `scanResearchSignal`), `scopeFor` (trusted server-only input), `enabled`, and `clock`.
- `durableResearchPreviewTick.mjs` reuses existing `createDurableDemoPreview` and `createDemoWorkerClaim`; it **must not** be mounted as a separate worker. Its `tick(scheduledTime)` is only for a trusted internal on-demand caller and uses the existing durable five-minute claim. Its output is a read-only report of at most ten entries.
- A successful research report is **not** a protected position, a buy/sell decision, authorization, or permission to call `demoTradingRuntime.run`.

## Explicit prohibitions

Do not call this from an HTTP body, expose arbitrary account/symbol inputs, inject user-controlled configurations, add a second scheduler, or set demo/worker/execution flags to true. This batch does not arm stop loss or take profit and cannot resolve unknown orders. Existing manual stop, single account, ledger verification, atomic reservations, daily loss and exposure constraints remain mandatory for any later execution integration.

## Checks

From repo root, run:

`node --test src/binance/decisionEngine/runtime/{researchRuntimeAssembly,durableResearchPreviewTick}.test.mjs`

Staging verification of the actual Supabase durable claim, actual Testnet API, failure modes, worker compatibility, and Admin consumer is still required before connection. ZIP contains only the five files above; dependency stubs/copies used for local tests are **not** part of this ZIP.

Baseline before this batch: GitHub tree `e2fb4b3594bb9c5f5ac146db0a3a56cdfe6ad66d` (inspect branch head again before applying). Rollback: remove these five new files; no migration to undo.

# Batch 104 — Research scan preview bridge (additive only)

Baseline reviewed GitHub tree: `aa578e579986330025c2d0955896f5ce269191c3`.

This batch contains TWO library modules, TWO tests and this documentation. Nothing is mounted, scheduled, enabled or connected to execution. No existing file is replaced. All outputs explicitly deny trading authority.

## Purpose

- `researchScanPreviewBridge.mjs`: trusts only a backend `scopeFor()` provider, checks controls before any scan, calls an **existing** `createMarketScanner` instance once, then summarizes results. Do not expose it to HTTP client input.
- `researchScanReport.mjs`: validates the existing scanner's bounded, fail-closed result. It displays at most 10 rows from up to 20 scanned pairs, never exposes details useful as an executable order intent. STOPPED terminates a partial scan; unknown statuses fail closed.

## Integration for the later Replace stage (do not wire this now)

Existing components to reuse rather than copy: `MarketState`, `createMarketDataAdapter`, `scanResearchSignal`, `createMarketScanner`, `createDemoWorkerClaim`, `createDurableDemoPreview` and `createDemoWorkerCoordinator`. An authorized backend assembly will construct the scanner with `enabled` default false, inject a trusted server-side `scopeFor` provider, and use this bridge as an on-demand `preview` callback. The existing durable worker owns the 5-minute claim. This bridge does not add a scheduler or retry loop.

**Important:** `createDurableDemoPreview` currently ignores `preview()`'s return value. This batch does NOT change its existing behavior or promise report persistence; later integration must explicitly decide how to capture a bounded preview without leaking an execution permission. The preview bridge is intentionally not active until then.

## Constraints / verification

- Test locally: `node --test src/binance/decisionEngine/runtime/researchScanReport.test.mjs src/binance/decisionEngine/runtime/researchScanPreviewBridge.test.mjs`
- At most **10** report rows; no new DB selects or writes, no Binance calls beyond the existing scanner, no new scheduler, no auto order execution.
- `enabled()` defaults false. Scope must be server-controlled and `SPOT_DEMO` with all control booleans explicitly false.
- Full repository regression, real Testnet requests, Admin consumer parity, running worker claims, and SQL staging tests are NOT covered by these isolated tests.

Rollback: delete only the five new Batch 104 files. No prior modules or database schema are modified.

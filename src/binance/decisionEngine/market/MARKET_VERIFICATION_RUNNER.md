# Market verification integration helper
New files only. No workflow or runtime is changed. The runner accepts the existing verifySpotTestnetMarket function and calls it at most once, only after offline tests pass. It does not perform retries, database access or order execution. Strict public verification is the default; optional mode accepts only the existing validated HTTP 451 evidence as a nonfatal blocked result. BLOCKED never means verified.

Future workflow replacement should call runMarketVerification with the existing probe and explicit offline success from its dependency job, print the report, append formatMarketVerificationSummary to GITHUB_STEP_SUMMARY, and set process.exitCode from the report. Do not expose the offline success input as an operator override. This helper is not a release authorization mechanism.

Run: `node --test src/binance/decisionEngine/market/marketVerification{Evidence,Report,Runner,Summary}.test.mjs` from repository root. No credentials required.

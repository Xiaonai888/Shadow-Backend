# No. 03 final offline regression and workflow handoff
New tests only; no network, SQL, deployment, or runtime changes. Run `node --test src/binance/decisionEngine/market/marketVerification*.test.mjs scripts/binance-market-verification-cli.test.mjs`.
The existing Binance Market Evidence Integration workflow includes these tests by glob. After it passes, replace only the public job's inline shell probe in `.github/workflows/binance-market-scanner-verification.yml` with the following step (retain the existing offline job and public job dependency):

```yaml
      - name: Verify public Testnet market
        env:
          OFFLINE_RESULT: ${{ needs.offline-scanner.result }}
          REQUIRE_PUBLIC_VERIFICATION: ${{ inputs.require_public_verification }}
        run: node scripts/binance-market-verification-cli.mjs
```
Do not run both probes. Strict=false permits HTTP 451 as BLOCKED, never VERIFIED. All other errors fail. Strict=true requires actual public verification. The CLI trusts CI job status; it does not authorize trading. Public verification must remain pending until a permitted environment succeeds. No additional new modules are required for this handoff. Existing workflow is not changed by this ZIP.

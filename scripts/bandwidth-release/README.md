# Shadow bandwidth release checks

All five files are NEW, optional local diagnostic tools. They are not imported by the server, do not change deployment settings, and do not add database calls or timers. Run in local clones, not on the production Render instance. Node 22 and Python 3.9+ recommended; install each repo's existing dependencies locally first. No real credentials are needed for the listed mock tests.

## 1. Verify source and regression tests
From Shadow-Backend root:

```sh
node scripts/bandwidth-release/verify.mjs backend .
node scripts/bandwidth-release/verify.mjs web ../Web-React-2
node scripts/bandwidth-release/verify.mjs admin ../AdminDashboard
```

Adjust sibling paths to your clones. Optional final `--source-only` skips tests. Each test file runs independently; a missing dependency or file is a failed check, not a pass. Source checks are limited indicators, not a security audit. Exit 1 = failed checks, 2 = warning requiring review, 0 = listed checks passed. PDF `delivery=direct` warning: the old Worker client and current presigned client share the same opt-in. An old cached client can reject the new response. Resolve or prove the old variant was never served before deploying. Do not change the flag or deploy automatically.

## 2. Compare provider traffic (offline)
Export compact Resource & Cost ZIPs before and after. Use the same configured Render service(s), representative workload and full Cambodia dates. Keep the original baseline ZIP.

```sh
python scripts/bandwidth-release/compare_render.py before.zip
python scripts/bandwidth-release/compare_render.py before.zip after.zip --deployed-at 2026-12-16T16:00:00+07:00
```
Replace the example deployment timestamp with the actual successful deployment timestamp. The tool excludes the deployment day unless it was fully post-deployment, partial days, incomplete service-hours and overlapping dates. It uses measured provider total_bytes once, never adds application attribution or archived totals to it. Aim for at least seven consecutive complete post-deploy days at comparable activity; 4.5 GB / 31 days = about 145.16 MB/day. A projection is not a bill or a guarantee. Check Render account usage and other services separately. For the comparison tool's own tests:

```sh
cd scripts/bandwidth-release
python -m unittest -v test_compare_render.py
```

## 3. Manual release and smoke-test checklist
- Confirm PDF opt-in protocol compatibility and private R2 CORS for actual reader origins. Test a purchased download, online read, expired/deleted protection, a non-buyer denied, interrupted download, and version preservation. Do not copy signed URLs or tokens into reports.
- Check Home cards, adult restrictions and language/account separation; Search exact, Khmer typo and correction submission; My Stories drafts, statistics, filters, create/edit and invalidation.
- Verify monitoring counters and old/new snapshot decoding; compare the report's source coverage, not just file size. Test compact ZIP for one day and seven days; progress cannot regress and reaches 100 only after full transfer; stop/retry and saved report work.
- Confirm payout jobs and Telegram/security recovery stay enabled as intended, and receipt cleanup can wait up to five minutes when idle. Check RAM, CPU, errors, and actual latency under similar load.
- Deploy manually only after resolving failed checks and warnings. Capture deployment timestamp and compare reports after representative traffic. No production tests have been run by these scripts.

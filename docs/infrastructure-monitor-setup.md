# Shadow infrastructure monitoring — setup and release gate

## Render environment (do not commit secrets)
Keep `SHADOW_INFRA_MONITOR_ENABLED=false` and `SHADOW_INFRA_SCHEDULER_ENABLED=false` until the owner finishes all batches and approves runtime testing. For manual diagnosis after deployment, enable the first flag only; enable scheduler after validating the report. Scheduler runs every five minutes after each completed run. Only one backend monitor owner should run it.

| Variable | Value / source |
|---|---|
| SHADOW_INFRA_MONITOR_ENABLED | false initially |
| SHADOW_INFRA_SCHEDULER_ENABLED | false initially |
| SHADOW_INFRA_READER_VERCEL_URL | stable current Reader production *.vercel.app origin, no path |
| SHADOW_INFRA_ADMIN_VERCEL_URL | stable current Admin production *.vercel.app origin, no path |
| SHADOW_INFRA_R2_CANARY_KEY | existing dedicated small PUBLIC image, e.g. monitoring/infrastructure-canary.png only after verifying it exists |
| SHADOW_INFRA_CF_ZONE_ID | Cloudflare zone ID of shadowerabook.site |
| SHADOW_INFRA_CF_READ_TOKEN | zone-scoped DNS Read and Workers Routes Read; no write permission |
| SHADOW_INFRA_VERCEL_TOKEN | appropriately scoped existing/new access token; keep server only; code performs GET only (token may grant more) |
| SHADOW_INFRA_VERCEL_TEAM_ID | team ID if applicable; otherwise omit |
| SHADOW_INFRA_VERCEL_READER_PROJECT_ID | Reader project ID |
| SHADOW_INFRA_VERCEL_ADMIN_PROJECT_ID | Admin project ID |
| SHADOW_INFRA_RENDER_READ_TOKEN | appropriately scoped Render API key; keep server only; code performs GET only (key may grant more) |
| SHADOW_INFRA_RENDER_SERVICE_ID | Backend service ID |

Existing R2 and Supabase env keys are reused, not replaced. Never paste tokens into chat, GitHub public variables, or source. Provider IDs and canary values are not guessed. Missing config returns UNKNOWN. Do not use a private image or change R2 access policy. If using a dedicated canary, upload it using the existing authorized direct Cloudflare workflow, then verify public delivery and HeadObject. No automatic creation or deletion.

## Independent monitor — GitHub Actions
Repository is currently public. Add only public values under Settings > Secrets and variables > Actions > Variables: the two Vercel origin URLs and public canary key listed above. Keep SHADOW_INFRA_EXTERNAL_ENABLED=false (or absent) until ready. Go to Actions > Shadow External Infrastructure Health > Run workflow on main. Manual runs are allowed while the schedule is disabled. Review the run Summary and download its artifact if needed. Once manual run verified, set SHADOW_INFRA_EXTERNAL_ENABLED=true. Schedule targets ten-minute intervals; GitHub does not guarantee punctual execution and disables inactive public-repo schedules after 60 days. No privileged data or provider API keys go to GitHub Actions. A failure is rechecked once after 60 seconds. Partial results remain partial; only confirmed failed checks mark the run failed. Healthy scheduled runs have a summary but no artifact; manual or failed runs keep an artifact for seven days. GitHub notification preferences are separate; no Telegram wiring here. No persistent cross-run deduplication or external dashboard ingestion yet. External results are read from GitHub Actions even if Shadow Admin is down. Internal full ZIP remains a separate cached snapshot.

## Verification and rollback
Run `node --test tests/infrastructure*.test.js` in the backend repo. Verify the SQL checkpoint exists with service_role permissions, run manual diagnosis only after owner approval, and verify Admin permissions, report export, cold/warm cache, and real provider probes. Unknown is not healthy. Check a manual GitHub workflow from outside Render. No production failure injection. Disable external variable and both Render flags to stop new work; disable workflow in Actions if necessary. Revert only this batch if required. Do not change existing DNS, Worker routes, payments or storage security.

# Shadow infrastructure monitoring — setup and release gate

## Render environment (do not commit secrets)
Keep `SHADOW_INFRA_MONITOR_ENABLED=false` and `SHADOW_INFRA_SCHEDULER_ENABLED=false` until the owner finishes all batches and approves runtime testing. For manual diagnosis after deployment, enable the first flag only; enable scheduler after validating the report. Scheduler runs every five minutes after each completed run. Only one backend monitor owner should run it.

| Variable | Value / source |
|---|---|
| SHADOW_INFRA_MONITOR_ENABLED | false initially |
| SHADOW_INFRA_SCHEDULER_ENABLED | false initially |
| SHADOW_INFRA_READER_VERCEL_URL | stable current Reader production *.vercel.app origin, no path |
| SHADOW_INFRA_ADMIN_VERCEL_URL | stable current Admin production *.vercel.app origin, no path |
| SHADOW_INFRA_R2_CANARY_KEY | existing verified PUBLIC image in shadow-media (optional comparison canary; no new bucket or upload needed) |
| SHADOW_INFRA_CF_ZONE_ID | Cloudflare zone ID of shadowerabook.site |
| SHADOW_INFRA_CF_READ_TOKEN | zone-scoped DNS Read and Workers Routes Read; no write permission |
| SHADOW_INFRA_VERCEL_TOKEN | optional; omit if owner declines a new token; keep server only; code performs GET only (token may grant more) |
| SHADOW_INFRA_VERCEL_TEAM_ID | team ID if applicable; otherwise omit |
| SHADOW_INFRA_VERCEL_READER_PROJECT_ID | Reader project ID |
| SHADOW_INFRA_VERCEL_ADMIN_PROJECT_ID | Admin project ID |
| SHADOW_INFRA_RENDER_READ_TOKEN | optional override; otherwise uses existing RENDER_API_KEY or SYSTEM_RENDER_API_KEY |
| SHADOW_INFRA_RENDER_SERVICE_ID | optional override; otherwise uses existing RENDER_SERVICE_ID or SYSTEM_RENDER_SERVICE_ID |
| SHADOW_INFRA_TELEGRAM_ENABLED | false until internal diagnostics and SQL are verified |
| SHADOW_INFRA_TELEGRAM_CHAT_ID | optional private destination override; otherwise uses TELEGRAM_ADMIN_CHAT_ID |
| SHADOW_INFRA_EXTERNAL_ALERTS_ENABLED | false until independent Telegram alerts are verified and ownership is intentionally transferred |

Existing R2 and Supabase env keys are reused, not replaced. Never paste tokens into chat, GitHub public variables, or source. Provider IDs and canary values are not guessed. Missing config returns UNKNOWN. Do not use a private image or change R2 access policy. Use an existing public canary key verified by HeadObject and CDN GET. The independent multi-image check also samples up to three distinct public story-cover directories from the public stories API. A missing single canary is not a service outage. No automatic creation or deletion.

## Independent monitor — GitHub Actions
Repository is currently public. Add only public values under Settings > Secrets and variables > Actions > Variables: the two Vercel origin URLs and public canary key listed above. Keep SHADOW_INFRA_EXTERNAL_ENABLED=false (or absent) until ready. Go to Actions > Shadow External Infrastructure Health > Run workflow on main. Manual runs are allowed while the schedule is disabled. Review the run Summary and download its artifact if needed. Once manual run verified, set SHADOW_INFRA_EXTERNAL_ENABLED=true. Schedule targets ten-minute intervals; GitHub does not guarantee punctual execution and disables inactive public-repo schedules after 60 days. No privileged data or provider API keys go to GitHub Actions. A failure is rechecked once after 60 seconds. Partial results remain partial; only confirmed failed checks other than a lone fixed canary mark the run failed. Healthy scheduled runs have a summary but no artifact; manual or failed runs keep an artifact for seven days. GitHub notification preferences are separate. Optional external Telegram alerts have cross-run artifact-based state; no automatic external dashboard ingestion yet. External results are read from GitHub Actions even if Shadow Admin is down. Internal full ZIP remains a separate cached snapshot.

## Important alerts (optional; default off)

- Internal Render alerts reuse the existing `TELEGRAM_BOT_TOKEN` and private `TELEGRAM_ADMIN_CHAT_ID` (or dedicated `SHADOW_INFRA_TELEGRAM_CHAT_ID`). Never expose these in frontend code, public variables, or GitHub source. Confirm the destination is owner-controlled before enabling.
- Apply the two existing SQL migrations (`20261207_infrastructure_diagnostics_checkpoint.sql` and `20261208_infrastructure_important_alerts.sql`) in Supabase and verify tables/RPC permissions. No additional SQL required for the shared alert policy.
- For external Telegram, if desired, use a separate low-impact monitoring bot, not a payment bot. Store `SHADOW_INFRA_EXTERNAL_BOT_TOKEN` and `SHADOW_INFRA_EXTERNAL_CHAT_ID` only in GitHub Actions Secrets. Set GitHub Actions Variable `SHADOW_INFRA_EXTERNAL_ALERTS_ENABLED=true` only after choosing that destination. Keep Render ownership flag false during initialization with internal Telegram disabled to prevent duplicate notifications.
- Run the workflow on main with `initialize_alert_state` selected while all critical public checks are healthy. Review the state artifact and silent initialization result. No live fault injection. Verify the bot's destination independently with an authorized test before transferring public alert ownership. Keep `SHADOW_INFRA_EXTERNAL_ALERTS_ENABLED=false` in Render if the external alert path is not verified. If transferring ownership, set the same flag to true in Render; the internal monitor then covers the private database check and admin login/device-limit alerts only. If external alerts are disabled later, restore internal ownership deliberately and avoid stale transition state.
- With external alerts disabled, internal alerts cover confirmed public and private symptoms while the backend and its Supabase alert claim RPC are reachable. If Render or Supabase itself is unavailable, internal delivery can fail. GitHub Actions remains an independent public monitor; its Telegram notifications require the separate bot configuration above.
- Both alert paths use the shared critical-probe policy. A broad CDN symptom requires valid evidence of two or three failed independently sampled covers on repeated checks; mixed, malformed or unavailable evidence is UNKNOWN and cannot clear an active incident. This does not prove Cloudflare as the root cause. A lone fixed canary is not an alert trigger.
- Alerts are transition-based, not routine success reports. Initial healthy state is silent with the real claim store. Internal login/device-limit events are deduplicated per scope with a five-minute cooldown; ordinary reader logins are not monitored. Claims/state are stored before sending, so ambiguous sends are not automatically retried; a notification may be lost. External state is retained in artifacts for seven days, requires recent completed workflow history and may need manual reinitialization after an extended pause. GitHub scheduled runs and Telegram are not guaranteed delivery.

## Verification and rollback
Run `node --test tests/infrastructure*.test.js` in the backend repo. Verify the SQL checkpoint exists with service_role permissions, run manual diagnosis only after owner approval, and verify Admin permissions, report export, cold/warm cache, and real provider probes. Unknown is not healthy. Check a manual GitHub workflow from outside Render. No production failure injection. Disable external schedule/alert variables and Render monitor/scheduler/Telegram flags to stop new work; disable workflow in Actions if necessary. Do not turn on external alert ownership unless external delivery is configured and verified. Revert only this batch if required. Do not change existing DNS, Worker routes, payments or storage security.

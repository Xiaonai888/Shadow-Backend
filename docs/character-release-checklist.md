# Character Registration — controlled release

## 1. Preflight (read-only)
- Run `sql/author_character_registration_release_check.sql` and review every row; do not assume structural PASS means runtime PASS.
- Run `sql/author_character_private_media_inventory.sql`. Save the counts. Do not skip this if the table has no rows in the UI.
- Confirm the Batch 29 Admin page, its search entry, and the exact new Worker route names in the actual deployed repositories/dashboard.
- Check Cloudflare for conflicting Worker names, routes, and the three rate-limit namespace IDs. The supplied names/IDs are proposed new values, not existing account resources. Choose unused IDs if needed.
- If the feature has already been deployed, arrange a character-only maintenance window and coordinate frontend/backend rollout. Do not disable the whole website. The current character routes depend on private mode and return errors until configured. Do not deploy this batch over an active feature without that plan.

## 2. Cloudflare R2 setup (no public access)
Create two new Standard Storage buckets only if they do not already exist with the expected purpose:
- `shadow-character-private-media` (images)
- `shadow-character-seo-stock` (small SEO JSON stock)
Keep r2.dev and custom-domain public access disabled on both. Do not modify the existing shared public bucket. Do not reuse a public bucket or expose credentials to Vite/frontend.
Create bucket-scoped Object Read & Write S3 credentials separately for each bucket. Save in Render secrets using `character-release.env.example`. Never paste actual secrets in GitHub or chat.
On the **private media** bucket only, add the CORS policy in `cors.dashboard.json` (dashboard JSON format). This permits presigned PUT from the production site, not public GET. Add a lifecycle expiration rule of 1 day ONLY for prefix `character-private-temp/`. Do not add a bucket-wide lifecycle expiry; final images and SEO stock are persistent. Do not change the public bucket lifecycle policy.
Generate a fresh 32-byte hex secret locally (`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). Store the same secret in Render and the media Worker's encrypted secret named `CHARACTER_MEDIA_GRANT_SECRET`. Never use JWT_SECRET or include the generated secret in a config file.

## 3. Worker configuration (disabled first)
Use Wrangler 4.36+ with the two provided configs (run from repo root). Check the active Cloudflare account first. Existing DNS must already proxy the production host. Do not replace DNS, site-wide routes or existing shared story SEO Worker.
```
npx wrangler whoami
npx wrangler deploy --config cloudflare/character-media/wrangler.toml --dry-run
npx wrangler deploy --config cloudflare/character-seo/wrangler.toml --dry-run
```
Dry-run verifies bundling/config, not actual R2 bindings or account route conflicts. Only after reviewing the preflight and obtaining a maintenance window if needed, deploy disabled configs; use `npx wrangler secret put CHARACTER_MEDIA_GRANT_SECRET --config cloudflare/character-media/wrangler.toml` to set the media Worker secret. Do not deploy the deprecated `cloudflare/character-seo/worker.mjs`. If that older Worker is already deployed on `/event/characters/*`, remove that obsolete route only after verifying it is the old character-only route and the protected SPA is ready. Preserve other routes.

## 4. Legacy media gate — stop if inventory shows any legacy rows
- Do not run destructive cleanup, delete objects, publish SEO or open the feature before resolving existing public copies. Old staged/retired objects also require inventory. If legacy objects exist, freeze character writes and cleanup across instances, run `node scripts/migrateAuthorCharacterLegacyMedia.mjs` in a trusted maintenance environment with the correct credentials, review counts, then copy verified batches using the existing CLI only after maintenance is confirmed. Follow its cursor. Copy is not revocation. There is no automatic public deletion in that script.
- Revoke verified old public objects, purge all relevant CDN aliases/cache variants and confirm old direct URLs return no image before launch. Check for unregistered/orphaned objects under the exact character prefixes too. Never delete a broad public prefix or touch unrelated data. If any public URL or missing private copy remains, stop. Retained legacy DB references are opaque identifiers; the count does not establish actual public exposure.
- If there are no legacy rows, verify there are no orphaned public character objects and proceed without migration. Keep temporary prefix expiration enabled.

## 5. Coordinated activation (only after preflight and migration gate)
- Set required Render variables and Worker secret, then enable the private media Worker by changing its `CHARACTER_PRIVATE_MEDIA_ENABLED` to `"true"` and deploying that config; enable `AUTHOR_CHARACTER_PRIVATE_MEDIA_ENABLED=true` on Render with the matching backend/frontend release. Test real upload and authenticated reads before enabling cleanup. Keep slot purchases disabled until wallet tests pass.
- Verify a guest gets 401 from detail/top10 API with no reader token and a valid private image path without the grant returns 401. Verify actual logged-in reader and owner can see images; expiry/refresh, switch account, staged cleanup, author create/edit/delete, view dedup, and paid slot tests. Confirm no public URL fallback.
- Once protected details and media work, enable `AUTHOR_CHARACTER_SEO_PUBLISHER_ENABLED=true` on Render, check Admin pipeline status manually, confirm initial R2 index exists and pending shards drain. Only then set `CHARACTER_STATIC_SEO_ENABLED="true"` in the SEO Worker config and deploy. Confirm public preview contains only name and optional public story title, no profile/biography or image. Check edit/delete/private and related story changes against live stock. Test rate limits and that no SEO request reaches Render/Supabase. Rate bindings are approximate per Cloudflare location.
- Keep the existing `/sitemap.xml` for story SEO. Submit `/sitemap-characters.xml` separately in Search Console only after validation. Shared story SEO infrastructure currently uses its own catalog; the supplied character Worker is a separate narrow adapter, not a replacement for the story system. Future domain migration requires updating route configs, current static stock SITE constant, CORS, media origin, and shared sitemap/SEO settings together.
- Enable cleanup only after media verification and a safe rollback plan. Enable slot purchase only after its own test passes. No live data or Cloudflare change is performed by these files alone.

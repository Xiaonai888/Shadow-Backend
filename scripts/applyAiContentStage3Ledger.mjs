// Append one isolated feature-sync record without rewriting historical records.
// Run once in Shadow-Backend repository root after copying Stage 3 Batch 1 files.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const path = resolve(process.cwd(), 'feature-sync/api-changes.json');
const raw = readFileSync(path, 'utf8');
const ledger = JSON.parse(raw);
if (ledger?.schemaVersion !== 1 || ledger?.repository !== 'Xiaonai888/Shadow-Backend'
    || !Array.isArray(ledger.changes)) throw new Error('AIC_LEDGER_SCHEMA_MISMATCH');
const entry = {
  changeId: 'SHADOW_AI_CONTENT_STAGE3_RESERVATION_01',
  featureId: 'SHADOW_AI_CONTENT_AUTO_POST',
  kind: 'feature',
  appImpact: 'review',
  summary: 'Stage 3 isolated foundation: add a pure timezone-aware due-slot calculator and a trusted service-role-only SQL reservation RPC. Database locks settings for per-language/category daily quota, validates the selected local slot and flags, selects READY content FIFO by AI/MANUAL/MIX with source and fallback constraints, and enforces unique local slot and content reservations. No public or Admin HTTP endpoint, provider calls, media upload, active scheduler, posting, deleting, new environment settings, or existing Auto Post route changes. No App consumer enabled; compatibility review pending.',
  paths: [
    'src/services/adminAIContent/scheduleEngine.js',
    'src/services/adminAIContent/claimStore.js',
    'src/services/adminAIContent/scheduleEngine.test.mjs',
    'sql/20261231_admin_ai_content_stage3_reservation_v1.sql',
    'scripts/applyAiContentStage3Ledger.mjs',
    'feature-sync/api-changes.json',
  ],
  tests: '10/10 focused Node 22 offline tests passed for DAILY/WEEKLY/SINGLE/INTERVAL, timezone DST edges, invalid schedules, claim input and mocked RPC; syntax passed. SQL migration and concurrent PostgreSQL reservation test are NOT run. No real Supabase, full CI, live worker, deployed Admin, external publish, or production performance verification. Keep publishing OFF.',
};
if (ledger.changes.some(c => c.changeId === entry.changeId)) {
  console.log('AIC_STAGE3_LEDGER_ALREADY_PRESENT');
  process.exit(0);
}
// Preserve the original ledger bytes in place, adding the one new record before the last array bracket.
const marker = /\n([ \t]*)\]([ \t]*\r?\n[ \t]*\}[ \t]*\r?\n?)$/;
const match = raw.match(marker);
if (!match || ledger.changes.length === 0) throw new Error('AIC_LEDGER_APPEND_LOCATION_UNSAFE');
const index = match.index;
const record = JSON.stringify(entry, null, 2).split('\n').join('\n    ');
const updated = raw.slice(0,index).replace(/[ \t\r\n]*$/, '') + ',\n    ' + record + raw.slice(index);
const parsed = JSON.parse(updated);
if (parsed.changes.length !== ledger.changes.length + 1
  || parsed.changes.at(-1)?.changeId !== entry.changeId) throw new Error('AIC_LEDGER_APPEND_VALIDATION_FAILED');
writeFileSync(path, updated, 'utf8');
console.log('AIC_STAGE3_LEDGER_APPENDED');

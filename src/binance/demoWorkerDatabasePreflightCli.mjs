import { pathToFileURL } from 'node:url';
import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { runDemoWorkerDatabasePreflight } from './demoWorkerDatabasePreflight.mjs';

const failed = stage => ({ status: 'FAILED', ledger: stage, policy: 'NOT_CHECKED',
  readOnly: true, researchOnly: true, executionAllowed: false });

export async function runDatabasePreflightCli({
  args = process.argv.slice(2), env = process.env,
  loadClient = async () => (await import('../config/supabase.js')).supabase,
  write = line => console.log(line)
} = {}) {
  let result;
  try {
    if (args.length !== 1 || args[0] !== '--read-only') {
      result = failed('EXPLICIT_READ_ONLY_REQUIRED');
    } else {
      let id;
      try { id = normalizeResearchAccountId(env.SHADOW_BINANCE_RESEARCH_ACCOUNT_ID); }
      catch { result = failed('INVALID_ACCOUNT_CONFIG'); }
      if (!result) {
        const client = await loadClient();
        result = await runDemoWorkerDatabasePreflight({ client, accountId: id });
      }
    }
  } catch { result = failed('CLIENT_UNAVAILABLE'); }
  write(JSON.stringify(result));
  return result.status === 'READY_READ_ONLY' ? 0 : result.status === 'BLOCKED' ? 2 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDatabasePreflightCli().then(code => { process.exitCode = code; }).catch(() => {
    console.error('DEMO_DATABASE_PREFLIGHT_FAILED');
    process.exitCode = 1;
  });
}

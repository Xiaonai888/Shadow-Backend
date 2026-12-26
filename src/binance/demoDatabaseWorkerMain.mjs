import {EventEmitter} from 'node:events';
import {pathToFileURL} from 'node:url';
import {readDemoWorkerStartupConfig} from './demoWorkerStartupConfig.mjs';
import {launchDemoDatabaseWorker} from './demoDatabaseWorkerLauncher.mjs';

// Explicit entrypoint only: never load database credentials on a disabled run.
export async function main({signals = process} = {}) {
  return launchDemoDatabaseWorker({
    readConfig: readDemoWorkerStartupConfig,
    async load({env}) {
      const {supabase} = await import('../config/supabase.js');
      const {createAccountVault} = await import('./accountVault.mjs');
      const {assembleDemoDatabaseWorkerEntrypoint} =
        await import('./demoDatabaseWorkerEntrypointAssembly.mjs');
      return assembleDemoDatabaseWorkerEntrypoint({
        client: supabase,
        vault: createAccountVault(env.SHADOW_BINANCE_VAULT_KEY),
        env,
        signals
      });
    }
  });
}

/**
 * Dedicated CLI process owner. The internal service receives a separate
 * EventEmitter, so only this owner attaches handlers to OS signals.
 * No scheduler, trading enablement, HTTP requests, or database writes added.
 */
export async function runDemoDatabaseWorkerCli({
  runMain = () => main({signals: new EventEmitter()}),
  signals = process,
  setKeepAlive = setInterval,
  clearKeepAlive = clearInterval,
  onFailure = () => { process.exitCode = 1; }
} = {}) {
  if (typeof runMain !== 'function' || typeof signals?.on !== 'function' ||
      typeof signals?.removeListener !== 'function' ||
      typeof setKeepAlive !== 'function' || typeof clearKeepAlive !== 'function' ||
      typeof onFailure !== 'function') throw Error('INVALID_WORKER_CLI_CONFIG');

  const result = await runMain();
  if (result?.status !== 'RUNNING') return Object.freeze({
    status: result?.status === 'DISABLED' ? 'DISABLED' : 'NOT_RUNNING',
    executionAllowed: false
  });
  if (typeof result.close !== 'function' || result.executionAllowed !== false) {
    try { await result?.close?.(); } catch { /* unsafe state remains denied */ }
    throw Error('UNSAFE_WORKER_RESULT');
  }

  let keepAlive = null;
  let closing = null;
  let attached = false;
  const failure = code => { try { onFailure(code); } catch { /* never reveal secrets */ } };
  function detach() {
    if (attached) {
      signals.removeListener('SIGTERM', handleSignal);
      signals.removeListener('SIGINT', handleSignal);
      attached = false;
    }
  }
  function close() {
    if (!closing) {
      detach();
      if (keepAlive !== null) {
        try { clearKeepAlive(keepAlive); } catch { failure('WORKER_TIMER_STOP_FAILED'); }
        keepAlive = null;
      }
      closing = Promise.resolve().then(() => result.close()).catch(() => {
        failure('WORKER_CLOSE_FAILED');
        throw Error('WORKER_CLOSE_FAILED');
      });
    }
    return closing;
  }
  function handleSignal() { void close().catch(() => {}); }

  try {
    keepAlive = setKeepAlive(() => {}, 60000);
    if (keepAlive == null) throw Error('TIMER_UNAVAILABLE');
    signals.on('SIGTERM', handleSignal);
    attached = true;
    signals.on('SIGINT', handleSignal);
  } catch {
    await close().catch(() => {});
    failure('WORKER_SUPERVISION_FAILED');
    throw Error('WORKER_SUPERVISION_FAILED');
  }

  return Object.freeze({status: 'RUNNING', executionAllowed: false, close});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDemoDatabaseWorkerCli().catch(() => {
    console.error('DEMO_WORKER_START_FAILED');
    process.exitCode = 1;
  });
}

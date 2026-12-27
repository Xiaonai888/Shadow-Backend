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
      const options = {
        client: supabase,
        vault: createAccountVault(env.SHADOW_BINANCE_VAULT_KEY),
        env, signals
      };
      const isolatedStaging = () => env.SHADOW_BINANCE_PROTECTIVE_STAGING === 'true';
      const protectiveEnabled = () =>
        env.SHADOW_BINANCE_PROTECTIVE_MONITOR_ENABLED === 'true' &&
        readDemoWorkerStartupConfig(env).enabled === true;
      if (!isolatedStaging() || !protectiveEnabled()) {
        return assembleDemoDatabaseWorkerEntrypoint(options);
      }
      const config = readDemoWorkerStartupConfig(env);
      if (config.mode !== 'SPOT_DEMO' || config.executionAllowed !== false)
        throw Error('UNSAFE_PROTECTIVE_WORKER_CONFIG');
      const {createDemoProtectionDurableReader} = await import('./demoProtectionDurableReader.mjs');
      const {createDemoProtectionMonitor} = await import('./demoProtectionMonitor.mjs');
      const {createDemoMarketData} = await import('./demoMarketData.mjs');
      const {createProtectiveExitTrustedScopeHookAssembly} = await import(
        './decisionEngine/runtime/protectiveExitTrustedScopeHookAssembly.mjs');
      let revoked = false, draining = null, closing = null;
      const enabled = () => {
        try { return !revoked && isolatedStaging() && protectiveEnabled(); }
        catch { return false; }
      };
      const reader = createDemoProtectionDurableReader(supabase);
      const quoteFor = createDemoMarketData();
      const fixed = createDemoProtectionMonitor({reader, quoteFor, enabled});
      // Explicit staging opt-in; never enable order execution.
      const trailingRequested = env.SHADOW_BINANCE_PROTECTIVE_TRAILING_ENABLED === 'true';
      const bpsText = env.SHADOW_BINANCE_PROTECTIVE_TRAILING_BPS;
      const trailingBps = Number(bpsText);
      if (trailingRequested && (!/^[1-9][0-9]{0,3}$/.test(bpsText ?? '') ||
          !Number.isInteger(trailingBps) || trailingBps > 5000))
        throw Error('INVALID_PROTECTIVE_TRAILING_BPS');
      const trailingEnabled = () => trailingRequested && enabled() &&
        env.SHADOW_BINANCE_PROTECTIVE_TRAILING_ENABLED === 'true' &&
        env.SHADOW_BINANCE_PROTECTIVE_TRAILING_BPS === bpsText;
      let trailing;
      if (trailingRequested) {
        const {createDemoTrailingPreview} = await import('./demoTrailingPreview.mjs');
        const {createDemoTrailingPreviewStore} = await import('./demoTrailingPreviewStore.mjs');
        trailing = createDemoTrailingPreview({reader, quoteFor,
          store: createDemoTrailingPreviewStore(supabase), enabled: trailingEnabled,
          trailingBps, requireScope: true});
      }
      const assembly = createProtectiveExitTrustedScopeHookAssembly({
        client: supabase, reader, accountId: config.accountId, fixed, trailing, trailingEnabled, enabled, isolatedStaging
      });
      const protectiveHook = Object.freeze({
        observe: assembly.hook.observe,
        revoke() { if (!revoked) { revoked = true; assembly.hook.revoke(); } },
        drain() {
          // Revoke synchronously, before any awaited drain begins.
          if (!revoked) { revoked = true; assembly.hook.revoke(); }
          if (!draining) draining = Promise.resolve().then(() => assembly.close());
          return draining;
        },
        diagnostics: assembly.hook.diagnostics
      });
      try {
        const service = assembleDemoDatabaseWorkerEntrypoint({
          ...options, protectiveHook, protectiveEnabled: enabled, isolatedStaging
        });
        return Object.freeze({
          ...service,
          async start() {
            if (closing || revoked) return false;
            try {
              const started = await service.start();
              if (started !== true) await protectiveHook.drain();
              return started;
            } catch (error) {
              await protectiveHook.drain().catch(() => {});
              throw error;
            }
          },
          close() {
            if (!closing) {
              protectiveHook.revoke();
              closing = Promise.all([
                Promise.resolve().then(() => service.close()),
                protectiveHook.drain()
              ]).then(() => undefined);
            }
            return closing;
          }
        });
      } catch (error) {
        await protectiveHook.drain().catch(() => {});
        throw error;
      }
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

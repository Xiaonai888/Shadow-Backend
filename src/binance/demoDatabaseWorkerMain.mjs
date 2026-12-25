import {pathToFileURL} from 'node:url';
import {readDemoWorkerStartupConfig} from './demoWorkerStartupConfig.mjs';
import {launchDemoDatabaseWorker} from './demoDatabaseWorkerLauncher.mjs';
export async function main(){
 return launchDemoDatabaseWorker({readConfig:readDemoWorkerStartupConfig,async load({env,signals}){
  const {supabase}=await import('../config/supabase.js');
  const {createAccountVault}=await import('./accountVault.mjs');
  const {assembleDemoDatabaseWorkerEntrypoint}=await import('./demoDatabaseWorkerEntrypointAssembly.mjs');
  return assembleDemoDatabaseWorkerEntrypoint({client:supabase,vault:createAccountVault(env.SHADOW_BINANCE_VAULT_KEY),env,signals});
 }});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().then(result=>{
  if(result.status!=='RUNNING')return;
  // Existing scheduler is unref'ed; keep only this dedicated process alive.
  const keepAlive=setInterval(()=>{},60000);
  const stop=()=>{clearInterval(keepAlive);result.close().catch(()=>{process.exitCode=1;});};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }).catch(()=>{console.error('DEMO_WORKER_START_FAILED');process.exitCode=1;});
}

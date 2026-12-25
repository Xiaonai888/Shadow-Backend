import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoDatabaseWorkerEntrypoint} from './demoDatabaseWorkerEntrypoint.mjs';
export function fixture(env={}) {let assemble,options;const owner={};const service=createDemoDatabaseWorkerEntrypoint({env,client:{rpc(){}},vault:{},startup(o){assemble=o.assemble;return {};},lifecycle(){return owner;},assembleRuntime(o){options=o;return {};},createOwner(){return owner;}});return {service,owner,assemble,getOptions:()=>options};}
export const flags=()=>Object.fromEntries(['SHADOW_BINANCE_WORKER_ENABLED','SHADOW_BINANCE_DEMO_ENABLED','SHADOW_BINANCE_SCHEDULE_ENABLED','SHADOW_BINANCE_PROCESS_OWNER_ENABLED'].map(k=>[k,'true']));
export const config={mode:'SPOT_DEMO',executionAllowed:false,accountId:'11111111-1111-4111-8111-111111111111'};
test('disabled cannot assemble',()=>{const f=fixture();assert.throws(()=>f.assemble(config),/START_BLOCKED/);assert.equal(f.getOptions(),undefined);});
test('explicit demo assembly passes account and dynamic flag gate',()=>{const env=flags(),f=fixture(env);assert.equal(f.assemble(config),f.owner);assert.equal(f.getOptions().accountId,config.accountId);assert.equal(f.getOptions().enabled(),true);env.SHADOW_BINANCE_PROCESS_OWNER_ENABLED='false';assert.equal(f.getOptions().enabled(),false);});

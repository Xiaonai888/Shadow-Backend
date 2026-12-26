import test from 'node:test';
import assert from 'node:assert/strict';
import {executeVerification} from '../../../../scripts/binance-market-verification-cli.mjs';
for(const offlineResult of ['failure','cancelled','skipped']) test(`CI ${offlineResult} never probes`,async()=>{let calls=0;let summaries=[];const r=await executeVerification({offlineResult,strict:'false',probe:async()=>{calls++;},writeSummary:s=>summaries.push(s)});assert.equal(calls,0);assert.equal(r.exitCode,1);assert.equal(summaries.length,1);assert.match(summaries[0],/Public Testnet: NOT_RUN/);});
for(const strict of ['FALSE','0','',false]) test(`invalid strict ${String(strict)}`,async()=>{let calls=0;await assert.rejects(executeVerification({offlineResult:'success',strict,probe:async()=>{calls++;}}),/INVALID_CI_INPUT/);assert.equal(calls,0);});

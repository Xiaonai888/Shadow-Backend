import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskReservedEvidenceReader} from './demoRiskReservedEvidenceReader.mjs';
const intent={accountId:'a',id:'r',symbol:'BTCUSDT'};
const evidence={accountId:'a',reservationId:'r',symbol:'BTCUSDT',mode:'SPOT_DEMO',complete:true,at:20000};
function reader(data,error=null){return createDemoRiskReservedEvidenceReader({clock:()=>20000,client:{schema(name){assert.equal(name,'public');return {async rpc(name,args){assert.equal(name,'binance_bot_demo_reserved_risk_evidence');assert.deepEqual(args,{p_account:'a',p_reservation:'r',p_symbol:'BTCUSDT'});return {data,error};}};}}});}
test('reads scoped reservation evidence',async()=>assert.deepEqual(await reader(evidence)(intent),evidence));
test('rejects stale, future, cross-account and incomplete evidence',async()=>{for(const patch of [{at:4999},{at:20001},{accountId:'b'},{reservationId:'other'},{symbol:'ETHUSDT'},{complete:false},{mode:'LIVE'}])await assert.rejects(reader({...evidence,...patch})(intent));await assert.rejects(reader(evidence,new Error('offline'))(intent));});

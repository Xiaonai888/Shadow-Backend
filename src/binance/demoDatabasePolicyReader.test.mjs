import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoDatabasePolicyReader} from './demoDatabasePolicyReader.mjs';
const scope={accountId:'a',ledgerAt:100};
const data={accountId:'a',controlsAt:101,researchOnly:true,executionAllowed:false};
const reader=(value)=>createDemoDatabasePolicyReader({accountId:'a',clock:()=>102,client:{async rpc(name,args){assert.equal(name,'binance_bot_read_research_policy');assert.deepEqual(args,{p_account:'a'});return value;}}});
test('reads verified observation without changing timestamp',async()=>assert.deepEqual(await reader({data})(scope),data));
test('denies stale or unsafe policy',async()=>{for(const patch of [{controlsAt:99},{controlsAt:103},{executionAllowed:true},{accountId:'b'}])await assert.rejects(reader({data:{...data,...patch}})(scope));});
test('denies missing RPC or row',async()=>{await assert.rejects(reader({error:{}})(scope));await assert.rejects(reader({data:null})(scope));});

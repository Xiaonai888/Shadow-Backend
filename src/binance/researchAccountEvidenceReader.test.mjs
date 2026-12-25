import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createResearchAccountBalanceReader } from './researchAccountBalanceReader.mjs';
import { normalizeResearchLedger, valueResearchAccount } from './researchAccountValuation.mjs';
import { createResearchAccountEvidenceReader } from './researchAccountEvidenceReader.mjs';

const NOW=1800000000000, id='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
const keys={apiKey:'offline-fixture',secret:'offline-fixture'};
const position={symbol:'BTCUSDT',base:'BTC',quote:'USDT',quantity:'1',costQuote:'99'};
const ledger=()=>({accountId:id,mode:'SPOT_DEMO',status:'LEDGER_READY',at:NOW,
  researchOnly:true,executionAllowed:false,databaseEnabled:true,pending:false,
  maxDailyLoss:'100',dailyPnl:'-5',positions:[{...position}]});
const balances=()=>[{asset:'USDT',free:'900',locked:'0'},{asset:'BTC',free:'1',locked:'0'}];
const balance=()=>({at:NOW,balances:balances(),researchOnly:true,executionAllowed:false});
const mark=()=>({symbol:'BTCUSDT',base:'BTC',quote:'USDT',bid:'99.99',ask:'100.01',at:NOW,
  quoteRequestedAt:NOW-10,quoteReceivedAt:NOW,quoteSource:'TESTNET_BOOK_TICKER',quoteTimestampBasis:'SERVER_RECEIVE'});
const response=rows=>({ok:true,json:async()=>({accountType:'SPOT',canTrade:true,balances:rows})});
const value=(overrides={})=>valueResearchAccount({accountId:id,ledger:ledger(),balance:balance(),quotes:[mark()],nowMs:NOW,...overrides});
function fixture(overrides={}){
  const calls=[];
  const client={schema(schema){assert.equal(schema,'public');return{
    async rpc(name,params){calls.push('ledger');assert.equal(name,'binance_bot_research_account_ledger_snapshot');assert.deepEqual(params,{p_account:id});return {data:ledger(),error:null};},
    from(name){assert.equal(name,'binance_bot_accounts');return {select(){return this;},eq(k,v){assert.equal(k,'id');assert.equal(v,id);return this;},
      async maybeSingle(){calls.push('credentials');return {data:{id,connected:true,credentials:'fixture-ciphertext'},error:null};}};}
  };}};
  const reader=createResearchAccountEvidenceReader({client,vault:{open(accountId){assert.equal(accountId,id);return keys;}},
    enabled:()=>true,clock:()=>NOW,
    fetcher:async(url,opts)=>{calls.push('balance');assert.equal(new URL(url).pathname,'/api/v3/account');assert.equal(opts.method,'GET');return response(balances());},
    marketFor:async symbol=>{calls.push('mark');assert.equal(symbol,'BTCUSDT');return mark();},...overrides});
  return {reader,calls};
}

test('signed balance read is Testnet GET only, exact decimals, zero assets removed',async()=>{
  let calls=0;
  const read=createResearchAccountBalanceReader({clock:()=>NOW,fetcher:async(url,opt)=>{
    calls++;
    const u=new URL(url);
    assert.equal(u.origin,'https://testnet.binance.vision');
    assert.equal(u.pathname,'/api/v3/account');
    assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');
    assert.equal(opt.headers['X-MBX-APIKEY'],keys.apiKey);
    assert.equal(u.searchParams.get('signature'),createHmac('sha256',keys.secret)
      .update('timestamp='+NOW+'&recvWindow=5000').digest('hex'));
    return response([...balances(),{asset:'ETH',free:'0.000',locked:'0'}]);
  }});
  const result=await read(keys);
  assert.deepEqual(result.balances,balances());assert.equal(calls,1);
  assert.equal(result.executionAllowed,false);assert.equal(result.apiKey,undefined);
});

test('balance rejects malformed/duplicate/missing or excessively many nonzero assets',async()=>{
  for(const rows of [
    [...balances(),balances()[0]], [balances()[1]],
    [{asset:'USDT',free:1,locked:'0'}],
    [{asset:'USDT',free:'-1',locked:'0'}],
    [balances()[0],...Array.from({length:11},(_,i)=>({asset:'A'+i,free:'1',locked:'0'}))]
  ]){
    const read=createResearchAccountBalanceReader({clock:()=>NOW,fetcher:async()=>response(rows)});
    await assert.rejects(read(keys),/RESEARCH_BALANCE_UNAVAILABLE/);
  }
});

test('ledger must be fresh active account, unlocked and under absolute loss cap',()=>{
  for(const patch of [{accountId:other},{at:NOW-15001},{pending:true},{databaseEnabled:false},
    {dailyPnl:'-100'},{positions:[position,position]},{positions:[{...position,quote:'USDC'}]}])
    assert.throws(()=>normalizeResearchLedger({accountId:id,ledger:{...ledger(),...patch},nowMs:NOW}));
});

test('valuation uses bid equity, conservative exposure, exact loss and earliest observation',()=>{
  assert.deepEqual(value(),{accountId:id,mode:'SPOT_DEMO',at:NOW-10,
    equity:'999.99',available:'900',exposure:'100.01',dailyLoss:'5',openPositions:1});
  const p={...position,quantity:'0.000000000000000001',costQuote:'0'};
  const a=value({ledger:{...ledger(),positions:[p]},balance:{...balance(),balances:[balances()[0],{asset:'BTC',free:p.quantity,locked:'0'}]},
    quotes:[{...mark(),bid:'1.1',ask:'1.1'}]});
  assert.equal(a.equity,'900.000000000000000001');assert.equal(a.exposure,'0.000000000000000002');
});

test('untracked, locked, missing balance, incorrect marks, and staleness fail closed',()=>{
  for(const p of [
    {balance:{...balance(),balances:[...balances(),{asset:'ETH',free:'1',locked:'0'}]}},
    {balance:{...balance(),balances:[balances()[0],{asset:'BTC',free:'0.9',locked:'0.1'}]}},
    {balance:{...balance(),balances:[balances()[0]]}},
    {quotes:[{...mark(),base:'ETH'}]}, {quotes:[{...mark(),bid:'110'}]}, {quotes:[]},
    {quotes:[{...mark(),quoteTimestampBasis:'EXCHANGE_EVENT'}]}, {nowMs:NOW+15001}
  ]) assert.throws(()=>value(p));
});

test('no open positions: cash-only account does not need quotes',()=>{
  const a=value({ledger:{...ledger(),positions:[],dailyPnl:'3'},
    balance:{...balance(),balances:[balances()[0]]},quotes:[]});
  assert.equal(a.equity,'900');assert.equal(a.exposure,'0');assert.equal(a.dailyLoss,'0');
});

test('reader composes scoped DB, actual credential lookup, signed balance and market observation',async()=>{
  const {reader,calls}=fixture();
  const result=await reader.read({accountId:id});
  assert.equal(result.status,'ACCOUNT_EVIDENCE_READY');
  assert.equal(result.account.equity,'999.99');
  assert.equal(result.exchangeEventVerified,false);
  assert.equal(result.executionAllowed,false);
  assert.equal(result.apiKey,undefined);
  assert.deepEqual(calls,['ledger','credentials','balance','mark']);
});

test('default-off and global pending order prevent external balance and marks',async()=>{
  const a=fixture({enabled:undefined});
  assert.equal((await a.reader.read({accountId:id})).status,'DISABLED');assert.deepEqual(a.calls,[]);
  let count=0;
  const b=fixture({client:{schema:()=>({rpc:async()=>({data:{...ledger(),pending:true},error:null})})},
    credentialsFor:async()=>{count++;return keys;}});
  assert.notEqual((await b.reader.read({accountId:id})).status,'ACCOUNT_EVIDENCE_READY');
  assert.equal(count,0);
});

test('untracked asset blocks expensive mark requests before fan-out',async()=>{
  const a=fixture({fetcher:async()=>response([...balances(),{asset:'ETH',free:'1',locked:'0'}])});
  assert.equal((await a.reader.read({accountId:id})).status,'BALANCE_UNVERIFIED');
  assert.deepEqual(a.calls,['ledger','credentials']);
});

test('busy, stop during signed read and stale clock cannot yield evidence',async()=>{
  let resolve,on=true;
  const a=fixture({enabled:()=>on,fetcher:()=>new Promise(r=>{resolve=r;})});
  const first=a.reader.read({accountId:id});
  assert.equal((await a.reader.read({accountId:id})).status,'BUSY');
  while(!resolve)await new Promise(r=>setImmediate(r));
  on=false;resolve(response(balances()));
  assert.equal((await first).status,'DISABLED');
  assert.ok(!a.calls.includes('mark'));
  let now=NOW;
  const b=fixture({clock:()=>now,marketFor:async()=>{now+=15001;return mark();}});
  assert.equal((await b.reader.read({accountId:id})).status,'LEDGER_STALE');
});

test('migration contract is service-role only, invoker and observational (static check)',()=>{
  const sql=readFileSync(new URL('../../sql/20261225_binance_research_account_ledger_snapshot.sql',import.meta.url),'utf8');
  assert.match(sql,/LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''/);
  assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role/);
  assert.match(sql,/TO service_role/);
  assert.match(sql,/LIMIT 11/);
  assert.match(sql,/r\.state IN \('RESERVED','UNKNOWN'\)/);
  assert.match(sql,/a\.credentials IS NOT NULL/);
  assert.doesNotMatch(sql,/\b(?:INSERT INTO|UPDATE public\.|DELETE FROM|CREATE TABLE)\b/i);
});

test('default market reader uses existing Testnet exchangeInfo and bookTicker GETs',async()=>{
  const endpoints=[];
  const a=fixture({marketFor:undefined,fetcher:async(url,opts)=>{
    const u=new URL(url);assert.equal(u.origin,'https://testnet.binance.vision');
    assert.notEqual(opts.method,'POST');assert.equal(opts.redirect,'error');
    endpoints.push(u.pathname);
    if(u.pathname==='/api/v3/account')return response(balances());
    assert.equal(u.searchParams.get('symbol'),'BTCUSDT');
    if(u.pathname==='/api/v3/exchangeInfo')return {ok:true,json:async()=>({symbols:[{
      symbol:'BTCUSDT',status:'TRADING',isSpotTradingAllowed:true,orderTypes:['MARKET'],
      baseAsset:'BTC',quoteAsset:'USDT',filters:[
        {filterType:'LOT_SIZE',stepSize:'0.001',minQty:'0.001',maxQty:'100'},
        {filterType:'MARKET_LOT_SIZE',stepSize:'0.001',minQty:'0.001',maxQty:'100'},
        {filterType:'MIN_NOTIONAL',minNotional:'5'}
      ]}]})};
    assert.equal(u.pathname,'/api/v3/ticker/bookTicker');
    return {ok:true,json:async()=>({symbol:'BTCUSDT',bidPrice:'99.99',askPrice:'100.01'})};
  }});
  const result=await a.reader.read({accountId:id});
  assert.equal(result.status,'ACCOUNT_EVIDENCE_READY');
  assert.equal(result.exchangeEventVerified,false);
  assert.deepEqual(endpoints,['/api/v3/account','/api/v3/exchangeInfo','/api/v3/ticker/bookTicker']);
});

test('account evidence matches the existing prepared-batch contract, not an order permit',async()=>{
  const {prepareResearchBatch}=await import('./decisionEngine/runtime/preparedResearchBatch.mjs');
  const {controls,protective,riskConfig,strategyConfig}=await import('./decisionEngine/verification/decisionFixtures.mjs');
  const result=await fixture().reader.read({accountId:id});
  const prepared=prepareResearchBatch({expectedAccountId:id,nowMs:NOW,source:{
    accountId:result.accountId,account:result.account,controlsAt:result.controlsAt,
    // Controls and policies must be independently supplied by trusted backend.
    batch:{symbols:['BTCUSDT'],interval:'5m',controls:{...controls},
      marketConfig:{maxAgeMs:15000,maxSpreadBps:10,trendGapPercent:0.1,highAtrPercent:10},
      strategyConfig},
    riskConfig,protectivePlans:[protective]
  }});
  assert.equal(prepared.decisionScopeFor({symbol:'BTCUSDT',interval:'5m',nowMs:NOW}).account.equity,'999.99');
  assert.equal(prepared.executionAllowed,false);
});

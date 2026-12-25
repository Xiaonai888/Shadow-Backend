// Loopback-only integration fixture. Uses the real Express router, real rate-limit,
// real security gate and real protection composition; all external boundaries are fakes.
// Node >=22.15 required (synchronous module hooks). Never import this in production.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import express from 'express';

export const scope=Object.freeze({
 accountId:'12345678-1234-1234-1234-123456789abc',
 reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'
});
export const previewPath='/api/binance/runtime/protection/preview';
export const input=Object.freeze({...scope,pin:'123456'});
const nativeFetch=globalThis.fetch;
const key=Symbol.for('shadow.binance.protection.http.fixture');
const routeUrl=new URL('../routes/adminBinance.routes.js',import.meta.url).href;
const gateUrl=new URL('../middleware/securityGate.middleware.js',import.meta.url).href;
const state=()=>globalThis[key];
const forbidden=()=>{throw Error('UNEXPECTED_DEPENDENCY_CALL');};
const fakeApi=()=>async()=>({status:200,body:{fixture:true}});
const byImport={
 '../config/supabase.js':{supabase:{schema: (...args)=>state().client.schema(...args)}},
 '../middleware/adminPermission.middleware.js':{requireAdminSession:(req,res,next)=>{
  state().calls.session++;
  const auth=req.headers.authorization;
  if(auth!=='Bearer fixture-owner'&&auth!=='Bearer fixture-staff')return res.status(401).json({error:'FIXTURE_SESSION_REQUIRED'});
  req.admin={role:auth==='Bearer fixture-owner'?'owner':'staff',admin_id:auth==='Bearer fixture-owner'?'fixture-owner-id':'fixture-staff-id'};
  return next();
 }},
 '../services/adminPasskeyPin.service.js':{verifyAdminPasskeyPin:async({admin,pin,purpose})=>{
  state().calls.pin++;assert.equal(admin?.role,'owner');
  state().calls.pinPurposes.push(purpose);
  return {ok:pin==='123456'};
 }},
 '../binance/hostBridge.mjs':{createHostBridge:()=>({authorize:async req=>{
  state().calls.grant++;return req.headers['x-binance-grant']==='fixture-grant'?{}:null;
 }})},
 '../binance/accountStore.mjs':{createAccountStore:()=>({})},
 '../binance/activeAccount.mjs':{createActiveAccount:()=>({current:async()=>{
  state().calls.active++;return {id:state().activeAccount};
 }})},
 '../binance/accountVault.mjs':{createAccountVault:forbidden},
 '../binance/accountManager.mjs':{createAccountManager:forbidden},
 '../binance/demoAccountProbe.mjs':{createDemoAccountProbe:forbidden},
 '../binance/accountApi.mjs':{createAccountApi:fakeApi},
 '../binance/demoRuntimeSafety.mjs':{createDemoRuntimeSafety:forbidden},
 '../binance/demoRuntimeProbe.mjs':{createRuntimeProbe:forbidden},
 '../binance/runtimeApi.mjs':{createRuntimeApi:fakeApi},
 '../binance/recoveryRuntime.mjs':{createRecoveryRuntime:forbidden},
 '../binance/recoveryAction.mjs':{createRecoveryAction:fakeApi},
 '../services/securityControlPlane.service.js':{
  isSecuritySafeMode:()=>state().safeMode,
  publishSecurityEvent:()=>{},
  reportGuardState:()=>{}
 }
};
function mockModule(specifier){
 const names=Object.keys(byImport[specifier]);
 const source='const read=()=>globalThis[Symbol.for("shadow.binance.protection.http.fixture")].imports['+
  JSON.stringify(specifier)+'];\n'+names.map(name=>
   name==='supabase'
    ? 'export const supabase={schema:(...args)=>read().supabase.schema(...args)};'
    : 'export const '+name+'=(...args)=>read()['+JSON.stringify(name)+'](...args);'
  ).join('\n');
 return 'data:text/javascript,'+encodeURIComponent(source);
}
const flags=['SHADOW_BINANCE_DEMO_ENABLED','SHADOW_BINANCE_ACCOUNT_ID','BINANCE_DEMO_PROTECTION_PREVIEW','BINANCE_DEMO_PROTECTION_TRAILING_PREVIEW','BINANCE_DEMO_PROTECTION_TRAILING_BPS'];
const json=data=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
function marketResponse(url,options){
 const current=state(),parsed=new URL(url);
 assert.equal(parsed.origin,'https://testnet.binance.vision');
 assert.equal(parsed.searchParams.get('symbol'),scope.symbol);
 assert.equal(options?.method??'GET','GET');
 current.calls.market.push(parsed.pathname);
 if(current.marketFailure)return new Response('',{status:502});
 if(parsed.pathname==='/api/v3/exchangeInfo')return json({symbols:[{
  symbol:scope.symbol,status:'TRADING',isSpotTradingAllowed:true,orderTypes:['MARKET'],
  baseAsset:'BTC',quoteAsset:'USDT',filters:[
   {filterType:'LOT_SIZE',stepSize:'0.001',minQty:'0.001',maxQty:'10'},
   {filterType:'MARKET_LOT_SIZE',stepSize:'0.001',minQty:'0.001',maxQty:'10'},
   {filterType:'MIN_NOTIONAL',minNotional:'10'}
  ]
 }]});
 if(parsed.pathname==='/api/v3/ticker/bookTicker')return json({symbol:scope.symbol,bidPrice:current.bid,askPrice:current.ask});
 throw Error('UNEXPECTED_MARKET_PATH');
}
function snapshot(current){
 const at=Date.now();
 return {...scope,mode:'SPOT_DEMO',status:current.snapshotStatus,
  researchOnly:true,executionAllowed:false,at:at-current.snapshotAge,
  entryPrice:'100',stopPrice:'90',takeProfitPrice:'120',quantity:'1',
  lastTradeId:'12',lastExecutedAt:new Date(at-1000).toISOString(),
  ...current.snapshotOverrides};
}
/** One fixture per process at a time; each test gets a fresh router/limiter. */
export async function createProtectionHttpFixture(t,options={}){
 assert.equal(globalThis[key],undefined,'Do not run fixtures concurrently in one process');
 const saved=Object.fromEntries(flags.map(name=>[name,process.env[name]]));
 const current={
  calls:{session:0,grant:0,pin:0,pinPurposes:[],active:0,rpc:0,market:[]},
  imports:byImport,activeAccount:scope.accountId,safeMode:false,
  snapshotStatus:'NOT_FOUND',snapshotAge:0,snapshotOverrides:{},
  bid:'95',ask:'96',marketFailure:false,...options
 };
 current.client={schema(name){
  assert.equal(name,'public');
  return {async rpc(name,args){
   current.calls.rpc++;
   assert.equal(name,'binance_bot_demo_protection_snapshot');
   assert.deepEqual(args,{p_account:scope.accountId,p_entry:scope.reservationId,p_symbol:scope.symbol});
   if(current.beforeSnapshot)await current.beforeSnapshot();
   if(current.snapshotError)return {data:null,error:{message:'fixture-unavailable'}};
   return {data:snapshot(current),error:null};
  }};
 }};
 globalThis[key]=current;
 let server,hook,closed=false;
 async function close(){
  if(closed)return;closed=true;
  try{hook?.deregister();hook=null;
   if(server?.listening){const done=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));server.closeAllConnections();await done;}
  }finally{
   globalThis.fetch=nativeFetch;delete globalThis[key];
   for(const name of flags){if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];}
  }
 }
 t.after(close);
 try{
  process.env.SHADOW_BINANCE_DEMO_ENABLED=options.demoEnabled===false?'false':'true';
  process.env.SHADOW_BINANCE_ACCOUNT_ID='fixture-demo';
  process.env.BINANCE_DEMO_PROTECTION_PREVIEW=options.previewEnabled===false?'false':'true';
  process.env.BINANCE_DEMO_PROTECTION_TRAILING_PREVIEW='false';
  process.env.BINANCE_DEMO_PROTECTION_TRAILING_BPS='200';
  // Even armed-preview tests cannot reach the real exchange.
  globalThis.fetch=async(url,opts)=>marketResponse(url,opts);
  const target=routeUrl+'?fixture='+randomUUID();
  hook=registerHooks({resolve(specifier,context,nextResolve){
   if((context.parentURL===target||context.parentURL===gateUrl)&&Object.hasOwn(byImport,specifier))
    return {url:mockModule(specifier),shortCircuit:true};
   return nextResolve(specifier,context);
  }});
  const {default:router}=await import(target);
  hook.deregister();hook=null;
  const app=express();app.use(express.json({limit:'16kb'}));
  app.use('/api/binance',router);
  app.use((_req,res)=>res.status(404).json({error:'NOT_FOUND'}));
  app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:'FIXTURE_HTTP_FAILURE'}));
  server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const request=async({path=previewPath,method='POST',body=input,session='owner',grant=true,headers={}}={})=>{
   const h={'content-type':'application/json',connection:'close',...headers};
   if(session)h.authorization='Bearer fixture-'+session;
   if(grant)h['x-binance-grant']='fixture-grant';
   const response=await nativeFetch(origin+path,{method,headers:h,
    ...(method==='GET'||method==='HEAD'||method==='OPTIONS'?{}:{body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(7000)});
   return {status:response.status,body:await response.json(),headers:response.headers};
  };
  return {request,calls:current.calls,current,close};
 }catch(error){await close();throw error;}
}

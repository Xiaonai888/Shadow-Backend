import { createRecoveryCredentials } from './recoveryCredentials.mjs';
import { parseDecimal } from './decisionEngine/core/decimal.mjs';
import { createDemoMarketData } from './demoMarketData.mjs';
import { createResearchAccountBalanceReader } from './researchAccountBalanceReader.mjs';
import { normalizeResearchLedger, valueResearchAccount } from './researchAccountValuation.mjs';
import { normalizeResearchAccountId, isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';

const deny=status=>Object.freeze({status,researchOnly:true,executionAllowed:false});

/**
 * Server-only account-wide evidence for Batch 05. Caller must authorize
 * account and provide synchronous authoritative enable/stop state.
 * One ledger RPC, existing credentials lookup, one balance GET, and at most
 * ten serial existing market reads. Never retries or starts a scheduler.
 * The database snapshot is observational; atomic order checks remain separate.
 */
export function createResearchAccountEvidenceReader({client,vault,enabled=()=>false,clock=Date.now,
  fetcher=fetch,credentialsFor,marketFor}={}) {
  if(typeof client?.schema!=='function'||![enabled,clock,fetcher].every(f=>typeof f==='function'))
    throw Error('INVALID_ACCOUNT_EVIDENCE_READER');
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  const guardedFetch=async(url,options)=>{
    if(!active())throw Error('RESEARCH_STOPPED');
    const result=await fetcher(url,options);
    if(!active())throw Error('RESEARCH_STOPPED');
    return result;
  };
  const creds=credentialsFor??createRecoveryCredentials({client,vault});
  const market=marketFor??createDemoMarketData({fetcher:guardedFetch,clock});
  const balanceFor=createResearchAccountBalanceReader({fetcher:guardedFetch,clock});
  if(typeof creds!=='function'||typeof market!=='function')throw Error('INVALID_ACCOUNT_EVIDENCE_READER');
  let busy=false;
  return Object.freeze({async read({accountId}={}){
    if(!active())return deny('DISABLED');
    let id;
    try{id=normalizeResearchAccountId(accountId);}catch{return deny('INVALID_SCOPE');}
    if(busy)return deny('BUSY');
    busy=true;
    try{
      const {data,error}=await client.schema('public').rpc('binance_bot_research_account_ledger_snapshot',{p_account:id});
      if(!active())return deny('DISABLED');
      if(error) return deny('LEDGER_UNAVAILABLE');
      const ledger=normalizeResearchLedger({accountId:id,ledger:data,nowMs:clock()});
      const current=()=>active()&&isResearchObservationFresh(ledger.at,clock());
      if(!current())return deny('LEDGER_STALE');
      const keys=await creds(id);
      if(!current())return deny(active()?'LEDGER_STALE':'DISABLED');
      const balance=await balanceFor(keys);
      if(!current())return deny(active()?'LEDGER_STALE':'DISABLED');
      // Detect mismatch BEFORE expensive market reads. No untracked assets,
      // locked funds or missing signed balance can fan out into quote requests.
      const open=new Map(ledger.positions.map(p=>[p.base,p]));
      for(const b of balance.balances){
        if(parseDecimal(b.locked)!==0n) return deny('BALANCE_UNVERIFIED');
        if(b.asset==='USDT')continue;
        const p=open.get(b.asset);
        if(!p||parseDecimal(b.free)!==parseDecimal(p.quantity))return deny('BALANCE_UNVERIFIED');
        open.delete(b.asset);
      }
      if(open.size!==0)return deny('BALANCE_UNVERIFIED');
      const quotes=[];
      for(const p of ledger.positions){
        if(!current())return deny(active()?'LEDGER_STALE':'DISABLED');
        quotes.push(await market(p.symbol));
        if(!current())return deny(active()?'LEDGER_STALE':'DISABLED');
      }
      const account=valueResearchAccount({accountId:id,ledger,balance,quotes,nowMs:clock()});
      if(!current())return deny(active()?'LEDGER_STALE':'DISABLED');
      return Object.freeze({status:'ACCOUNT_EVIDENCE_READY',accountId:id,account,
        controlsAt:ledger.at,databaseEnabled:true,pending:false,
        dailyLossBasis:'UTC_REALIZED_NET_BOT_LEDGER',exchangeEventVerified:false,
        researchOnly:true,executionAllowed:false});
    }catch{return deny(active()?'ACCOUNT_EVIDENCE_UNAVAILABLE':'DISABLED');}
    finally{busy=false;}
  }});
}

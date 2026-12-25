import { createRecoveryCredentials } from './recoveryCredentials.mjs';
import { createResearchAccountBalanceReader } from './researchAccountBalanceReader.mjs';
import { normalizeResearchAccountId,isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { normalizeAttestationInventory,sameAttestationInventory } from './demoRiskAttestationInventory.mjs';
import { assertAttestationBalance } from './demoRiskAttestationBalance.mjs';

const flags=Object.freeze({researchOnly:true,complete:false,executionAllowed:false,
  persisted:false,exchangeEventVerified:false});
const deny=status=>Object.freeze({status,...flags});

/**
 * Server-only, bound to one authorized demo account; default disabled.
 * Two active ledger reads, two credential reads and one signed Testnet GET,
 * no retry, scheduler, persistence, order endpoint or production fallback.
 * A matched candidate is not an execution permit and must not be accepted
 * from an HTTP client. SQL 156 remains owner-only.
 */
export function createDemoRiskAttestationReader({client,vault,accountId,
  enabled=()=>false,clock=Date.now,fetcher=fetch}={}){
  const id=normalizeResearchAccountId(accountId);
  if(typeof client?.schema!=='function'||typeof vault?.open!=='function'||
    ![enabled,clock,fetcher].every(v=>typeof v==='function'))
    throw Error('INVALID_ATTESTATION_READER');
  const scope=Object.freeze({accountId:id});
  const active=()=>{try{return enabled(scope)===true;}catch{return false;}};
  const credentialsFor=createRecoveryCredentials({client,vault});
  const balanceFor=createResearchAccountBalanceReader({clock,fetcher:async(url,opts)=>{
    if(!active())throw Error('ATTESTATION_DISABLED');
    const r=await fetcher(url,opts);
    if(!active())throw Error('ATTESTATION_DISABLED');
    return r;
  }});
  async function ledger(){
    const {data,error}=await client.schema('public').rpc(
      'binance_bot_research_account_ledger_snapshot',{p_account:id});
    if(error||!active())throw Error('ATTESTATION_LEDGER_UNAVAILABLE');
    return normalizeAttestationInventory({accountId:id,ledger:data,nowMs:clock()});
  }
  let busy=false;
  return Object.freeze({async read(){
    if(!active())return deny('DISABLED');
    if(busy)return deny('BUSY');
    busy=true;
    const fresh=at=>active()&&isResearchObservationFresh(at,clock());
    try{
      const before=await ledger();
      if(!fresh(before.at))return deny('STALE_OR_DISABLED');
      const keys=await credentialsFor(id);
      if(!fresh(before.at))return deny('STALE_OR_DISABLED');
      const balance=await balanceFor(keys);
      if(!fresh(before.at))return deny('STALE_OR_DISABLED');
      // Fail before another DB round trip when the exchange inventory differs.
      try{assertAttestationBalance(before.inventory,balance,clock());}
      catch{return deny('BALANCE_MISMATCH');}
      const currentKeys=await credentialsFor(id);
      if(!fresh(before.at))return deny('STALE_OR_DISABLED');
      if(keys.apiKey!==currentKeys.apiKey||keys.secret!==currentKeys.secret)
        return deny('CREDENTIALS_CHANGED');
      const after=await ledger();
      const now=clock();
      const observedAt=Math.min(before.at,balance.at,after.at);
      if(!active()||!isResearchObservationFresh(observedAt,now)||
        !isResearchObservationFresh(after.at,now))return deny('STALE_OR_DISABLED');
      if(balance.at<before.at||balance.at>after.at||!sameAttestationInventory(before,after))
        return deny('LEDGER_CHANGED');
      // Preserve decimals as strings; a later trusted SQL writer must cast
      // them to numeric inside PostgreSQL, never via JavaScript Number.
      const inventory=Object.freeze(after.inventory.map(p=>Object.freeze({
        symbol:p.symbol,quantity:p.quantity,costQuote:p.costQuote
      })));
      return Object.freeze({status:'INVENTORY_MATCHED',accountId:id,observedAt,inventory,...flags});
    }catch{return deny(active()?'ATTESTATION_UNAVAILABLE':'DISABLED');}
    finally{busy=false;}
  }});
}

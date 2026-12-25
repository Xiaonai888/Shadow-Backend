import { createResearchAccountEvidenceReader } from './researchAccountEvidenceReader.mjs';
import { createResearchAccountScopeReader } from './researchAccountScopeReader.mjs';
import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { createPreparedQuoteBoundRuntime } from './decisionEngine/runtime/preparedQuoteBoundRuntime.mjs';
import { createDurableResearchPreviewTick } from './decisionEngine/runtime/durableResearchPreviewTick.mjs';
import { createMarketDataAdapter } from './decisionEngine/market/marketDataAdapter.mjs';
import { MarketState } from './decisionEngine/market/marketState.mjs';

/**
 * Backend-only, one selected account, default OFF. The trusted host must
 * provide policyFor (preloaded versioned policy) and enabled (authoritative
 * account/stop state, synchronous). No mounting, scheduler, order API or
 * execution lease. Uses the EXISTING global durable five-minute claim.
 * Keep this instance long-lived; never create one per HTTP request.
 */
export function createResearchAccountPreviewRuntime({client,vault,accountId,policyFor,
  enabled=()=>false,clock=Date.now,fetcher=fetch}={}){
  const id=normalizeResearchAccountId(accountId);
  if(typeof client?.schema!=='function'||typeof vault?.open!=='function'||
     ![policyFor,enabled,clock,fetcher].every(f=>typeof f==='function'))
    throw Error('INVALID_ACCOUNT_PREVIEW_RUNTIME');
  const active=()=>{try{return enabled(Object.freeze({accountId:id}))===true;}catch{return false;}};
  const guardedFetch=async(url,options)=>{
    if(!active())throw Error('RESEARCH_STOPPED');
    const result=await fetcher(url,options);
    if(!active())throw Error('RESEARCH_STOPPED');
    return result;
  };
  const evidenceReader=createResearchAccountEvidenceReader({client,vault,enabled:active,clock,fetcher:guardedFetch});
  const readScope=createResearchAccountScopeReader({accountId:id,evidenceReader,policyFor,enabled:active,clock});
  const runtime=createPreparedQuoteBoundRuntime({accountId:id,readScope,enabled:active,clock,
    dataFor:createMarketDataAdapter({fetcher:guardedFetch,clock}),
    marketFor:config=>new MarketState(config)});
  // The durable claim must succeed BEFORE configuration, vault, or network IO.
  const durable=createDurableResearchPreviewTick({client,runtime,enabled:active,clock});
  return Object.freeze({
    tick(scheduledTime){return durable.tick(scheduledTime);}
  });
}

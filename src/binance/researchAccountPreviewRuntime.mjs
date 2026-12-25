import { createResearchAccountEvidenceReader } from './researchAccountEvidenceReader.mjs';
import { createResearchAccountScopeReader } from './researchAccountScopeReader.mjs';
import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { createPreparedQuoteBoundRuntime } from './decisionEngine/runtime/preparedQuoteBoundRuntime.mjs';
import { createDurableResearchPreviewTick } from './decisionEngine/runtime/durableResearchPreviewTick.mjs';
import { createScannerDiagnosticLoader } from './decisionEngine/market/scannerDiagnosticLoader.mjs';
import { createScannerDiagnosticBuffer } from './decisionEngine/market/scannerDiagnosticBuffer.mjs';
import { MarketState } from './decisionEngine/market/marketState.mjs';

// Backend-only, one selected account. Existing durable claim and cooldown
// remain authoritative. Diagnostics reuse the actual scan; no additional IO.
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
  const buffer=createScannerDiagnosticBuffer();
  const runtime=createPreparedQuoteBoundRuntime({accountId:id,readScope,enabled:active,clock,
    dataFor:createScannerDiagnosticLoader({fetcher:guardedFetch,clock,enabled:active,record:item=>buffer.record(item)}),
    marketFor:config=>new MarketState(config)});
  const durable=createDurableResearchPreviewTick({client,runtime,enabled:active,clock});
  const flags={researchOnly:true,executionAllowed:false};
  const empty=Object.freeze([]);
  const diagnostic=(status,items=empty)=>Object.freeze({status,...flags,items});
  let busy=false,latest=diagnostic('NOT_RUN');
  return Object.freeze({
    async tick(scheduledTime){
      if(!active()){latest=diagnostic('DISABLED');return Object.freeze({status:'DISABLED',...flags});}
      if(busy)return Object.freeze({status:'BUSY',...flags});
      busy=true;buffer.clear();latest=diagnostic('BUSY');
      try{
        const result=await durable.tick(scheduledTime);
        if(!active()){latest=diagnostic('DISABLED');return Object.freeze({status:'DISABLED',...flags});}
        if(result?.status==='RESEARCH_REPORT_READY'&&result.researchOnly===true&&result.executionAllowed===false){
          const symbols=new Set(result.items.map(item=>item.symbol));
          latest=diagnostic('DIAGNOSTICS_READY',Object.freeze(buffer.snapshot().filter(item=>symbols.has(item.symbol))));
        }else latest=diagnostic('NOT_AVAILABLE');
        return result;
      }catch{latest=diagnostic('PREVIEW_UNAVAILABLE');return Object.freeze({status:'PREVIEW_UNAVAILABLE',...flags});}
      finally{buffer.clear();busy=false;}
    },
    diagnostics(){
      if(!active()){latest=diagnostic('DISABLED');return latest;}
      return busy?diagnostic('BUSY'):latest;
    }
  });
}

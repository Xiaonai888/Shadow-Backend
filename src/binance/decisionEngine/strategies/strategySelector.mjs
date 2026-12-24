import {momentumCandidate} from './momentumStrategy.mjs';
export function selectResearchStrategy(a,c){
 if(a?.status!=='ANALYZED'||a.quote?.ok!==true)return {reason:'MARKET_NOT_READY'};
 if(a.regime?.regime!=='UP')return {reason:'REGIME_NOT_SUPPORTED'};
 const reason=momentumCandidate(a.features,c);
 return reason==='MOMENTUM_CANDIDATE'?{strategyId:'momentum-v1',reason}:{reason};
}

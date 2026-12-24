import {validateStrategyConfig} from './strategyConfig.mjs';
import {selectResearchStrategy} from './strategySelector.mjs';
import {analyzeMarket} from '../intelligence/marketIntelligence.mjs';
export function evaluateResearchSignal({analysis,config,nowMs}){
 const base={action:'WAIT',executionAllowed:false,researchOnly:true};
 try{
 const c=validateStrategyConfig(config);
 if(!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(analysis?.nowMs)||nowMs<analysis.nowMs||nowMs-analysis.nowMs>c.maxSignalAgeMs)return {...base,reason:'SIGNAL_STALE'};
 if(analysis.features&&(analysis.features.symbol!==analysis.symbol||analysis.features.interval!==analysis.interval))return {...base,reason:'SIGNAL_MISMATCH'};
 const result=selectResearchStrategy(analysis,c);
 return {...base,...result,configVersion:c.version,symbol:analysis.symbol,interval:analysis.interval,candleCloseMs:analysis.features?.closeMs??null, candidate:result.strategyId?'BUY_CANDIDATE':null};
 }catch{return {...base,reason:'SIGNAL_INPUT_INVALID'};}
}
export function scanResearchSignal({market,symbol,interval,nowMs,marketConfig,strategyConfig}){
 return evaluateResearchSignal({analysis:analyzeMarket({market,symbol,interval,nowMs,config:marketConfig}),config:strategyConfig,nowMs});
}

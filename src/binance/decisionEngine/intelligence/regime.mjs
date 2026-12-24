// Research labels only. Thresholds must be supplied by a versioned research configuration.
export function classifyRegime(f,config){
 const {trendGapPercent,highAtrPercent}=config??{};
 if(!Number.isFinite(trendGapPercent)||trendGapPercent<=0||!Number.isFinite(highAtrPercent)||highAtrPercent<=0)throw new Error('INVALID_REGIME_CONFIG');
 if(!f?.ok)return {regime:'UNKNOWN',reason:f?.reason??'FEATURES_UNAVAILABLE'};
 const {ema12,ema26,ema50,atrPercent}=f;
 if(![ema12,ema26,ema50].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(atrPercent)||atrPercent<0)return {regime:'UNKNOWN',reason:'INVALID_FEATURES'};
 const gap=(ema12/ema26-1)*100;
 const direction=gap>=trendGapPercent&&ema26>ema50?'UP':gap<=-trendGapPercent&&ema26<ema50?'DOWN':'SIDEWAYS';
 return {regime:atrPercent>=highAtrPercent?'HIGH_VOLATILITY':direction,direction,gapPercent:gap,atrPercent};
}

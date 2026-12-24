// Research candidate only; thresholds are not approved trading parameters.
export function momentumCandidate(f,c){
 if(!f?.ok||![f.rsi14,f.roc10,f.relativeVolume20,f.ema12,f.ema26,f.ema50,f.close].every(Number.isFinite)||f.rsi14<0||f.rsi14>100||f.relativeVolume20<0||[f.ema12,f.ema26,f.ema50,f.close].some(x=>x<=0))return 'INVALID_FEATURES';
 if(!(f.ema12>f.ema26&&f.ema26>f.ema50&&f.close>f.ema12))return 'TREND_NOT_CONFIRMED';
 if(f.rsi14<c.minRsi||f.rsi14>c.maxRsi||f.roc10<c.minRoc||f.relativeVolume20<c.minRelativeVolume)return 'MOMENTUM_NOT_CONFIRMED';
 return 'MOMENTUM_CANDIDATE';
}

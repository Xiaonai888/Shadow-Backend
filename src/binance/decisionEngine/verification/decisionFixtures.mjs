// Batch 95: deterministic, non-authorizing fixtures for offline unit tests only.
export const NOW = 1800000000000;
export const protective = Object.freeze({
  symbol:'BTCUSDT', interval:'5m', quantity:'1', entryPrice:'100',
  stopPrice:'95', takeProfitPrice:'115', feeBps:10, slippageBps:10,
});
export const account = Object.freeze({
  mode:'SPOT_DEMO', symbol:'BTCUSDT', at:NOW, equity:'1000',
  available:'900', exposure:'0', dailyLoss:'0', openPositions:0,
});
export const riskConfig = Object.freeze({
  scope:'spot_demo', version:'batch95-review-only', maxPositions:3,
  maxPositionFraction:'0.2', maxExposureFraction:'0.5',
  maxLossFraction:'0.05', maxDailyLossFraction:'0.1', minRewardRisk:'2',
});
export const controls = Object.freeze({
  mode:'SPOT_DEMO', manualStop:false, entriesPaused:false,
  pendingOrder:false, accountSwitchPending:false,
});
export const strategyConfig = Object.freeze({
  version:'batch95-review-only', maxSignalAgeMs:30000, minRsi:45,
  maxRsi:80, minRoc:0.1, minRelativeVolume:1,
});
export const analysis = Object.freeze({
  symbol:'BTCUSDT', interval:'5m', nowMs:NOW,
  status:'ANALYZED', quote:{ok:true}, regime:{regime:'UP'},
  features:{ok:true,symbol:'BTCUSDT',interval:'5m',closeMs:NOW-1,
    close:100,ema12:99,ema26:98,ema50:97,rsi14:60,roc10:1,relativeVolume20:1.5},
});
export const decisionRequest = Object.freeze({
  analysis, strategyConfig, riskConfig, account, protective, controls, nowMs:NOW,
});

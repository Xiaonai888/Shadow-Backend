import {seriesOf} from '../indicators/series.mjs';
import {trendMetrics} from '../indicators/trend.mjs';
import {momentumMetrics} from '../indicators/momentum.mjs';
import {volatilityMetrics} from '../indicators/volatility.mjs';
import {intervalMs,timestamp,symbolOf} from '../market/marketTypes.mjs';
export function marketFeatures({candles,symbol,interval,nowMs}) {
 symbolOf(symbol); timestamp(nowMs); const step=intervalMs(interval);
 const rows=seriesOf(candles);
 if(rows.length<50)return {ok:false,reason:'WARMUP_REQUIRED'};
 if(candles.some(c=>c.symbol!==symbol||c.interval!==interval))return {ok:false,reason:'SERIES_MISMATCH'};
 const last=candles.at(-1); if(last.closeMs!==Math.floor(nowMs/step)*step-1)return {ok:false,reason:'CANDLE_NOT_CURRENT'};
 const metrics={...trendMetrics(rows),...momentumMetrics(rows),...volatilityMetrics(rows)};
 if(Object.values(metrics).some(v=>!Number.isFinite(v)))return {ok:false,reason:'METRICS_UNAVAILABLE'};
 return {ok:true,symbol,interval,closeMs:last.closeMs,close:rows.at(-1).close,...metrics};
}

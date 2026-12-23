import {periodOf,mean} from './series.mjs';
export function sma(values,p){periodOf(p);return values.length<p?null:mean(values.slice(-p));}
export function ema(values,p){periodOf(p);if(values.length<p)return null;let e=mean(values.slice(0,p));const k=2/(p+1);for(const v of values.slice(p))e+=k*(v-e);return e;}
export function trendMetrics(rows){const c=rows.map(r=>r.close);return {sma20:sma(c,20),ema12:ema(c,12),ema26:ema(c,26),ema50:ema(c,50)};}

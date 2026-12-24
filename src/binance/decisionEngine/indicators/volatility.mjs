import {periodOf,mean} from './series.mjs';
export function atr(rows,p=14){periodOf(p);if(rows.length<=p)return null;const tr=rows.slice(1).map((r,i)=>Math.max(r.high-r.low,Math.abs(r.high-rows[i].close),Math.abs(r.low-rows[i].close)));let a=mean(tr.slice(0,p));for(const v of tr.slice(p))a+=(v-a)/p;return a;}
export function volatilityMetrics(rows){const a=atr(rows);const baseline=rows.length>=21?mean(rows.slice(-21,-1).map(r=>r.volume)):null;return {atr14:a,atrPercent:a===null?null:a/rows.at(-1).close*100,relativeVolume20:baseline>0?rows.at(-1).volume/baseline:null};}

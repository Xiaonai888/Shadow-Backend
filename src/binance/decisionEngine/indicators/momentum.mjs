import {periodOf} from './series.mjs';
export function rsi(values,p=14){periodOf(p);if(values.length<=p)return null;let g=0,l=0;for(let i=1;i<=p;i++){const d=values[i]-values[i-1];g+=Math.max(d,0)/p;l+=Math.max(-d,0)/p;}for(let i=p+1;i<values.length;i++){const d=values[i]-values[i-1];g+=(Math.max(d,0)-g)/p;l+=(Math.max(-d,0)-l)/p;}return l===0?(g===0?50:100):100-100/(1+g/l);}
export function momentumMetrics(rows){const c=rows.map(r=>r.close);return {rsi14:rsi(c),roc10:c.length>10?(c.at(-1)/c.at(-11)-1)*100:null};}

// No automatic judgment from incomplete or unmatched cohorts.
export function assessAudience(sample, baseline) {
 if (sample?.complete !== true || baseline?.complete !== true || !sample.audience || sample.audience !== baseline.audience) return null;
 const valid = x => Number.isInteger(x.uniqueImpressions) && x.uniqueImpressions >= 30 && Number.isInteger(x.uniqueQualifiedReads) && x.uniqueQualifiedReads >= 0 && x.uniqueQualifiedReads <= x.uniqueImpressions;
 if (!valid(sample) || !valid(baseline) || baseline.uniqueImpressions < 300) return null;
 const rate = sample.uniqueQualifiedReads / sample.uniqueImpressions;
 const reference = baseline.uniqueQualifiedReads / baseline.uniqueImpressions;
 if (reference <= 0) return null;
 // Conservative confidence interval for the difference of proportions (Wilson bounds).
 const bounds = x => { const n=x.uniqueImpressions,p=x.uniqueQualifiedReads/n,z=1.96,d=1+z*z/n,c=(p+z*z/(2*n))/d,w=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d; return [c-w,c+w]; };
 const [lo,hi]=bounds(sample),[bl,bh]=bounds(baseline);
 if (lo > bh && rate >= reference*1.2) return 'good';
 if (hi < bl && rate <= reference*0.8) return 'poor';
 return null;
}

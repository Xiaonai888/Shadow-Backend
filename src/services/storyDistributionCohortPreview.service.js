import { assessAudience } from './storyDistributionAudiencePolicy.service.js'
export function previewCohorts(samples, baselines) {
  if (!Array.isArray(samples) || !Array.isArray(baselines) || samples.length > 8 || baselines.length > 8) throw Error('INVALID_COHORT_ROWS')
  const normalize = r => ({ audience:r.audience, uniqueImpressions:Number(r.unique_impressions), uniqueQualifiedReads:Number(r.unique_qualified_reads), complete:r.complete===true })
  const refs = new Map(baselines.map(r=>[r.audience,normalize(r)]))
  return samples.map(normalize).map(s=>({ ...s, outcome:assessAudience(s,refs.get(s.audience)), mode:'report_only' }))
}

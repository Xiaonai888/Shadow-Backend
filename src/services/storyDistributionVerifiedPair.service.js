import { normalizeVerifiedSample } from './storyDistributionVerifiedSample.service.js'
import { normalizeVerifiedBaseline } from './storyDistributionVerifiedBaseline.service.js'
export function selectVerifiedPair({samples,baselines,day,storyId}) {
  if (!Array.isArray(samples)||!Array.isArray(baselines)||samples.length>8||baselines.length>8) throw Error('INVALID_COHORT_ROWS')
  const refs = baselines.map(normalizeVerifiedBaseline).filter(Boolean)
  const eligible = samples.map(r=>normalizeVerifiedSample(r,day,storyId)).filter(s=>s?.complete && s.uniqueImpressions>=30 && refs.filter(b=>b.audience===s.audience).length===1 && refs.some(b=>b.audience===s.audience && b.complete))
  if (new Set(eligible.map(s=>s.audience)).size!==eligible.length) throw Error('DUPLICATE_COHORT')
  eligible.sort((a,b)=>b.uniqueImpressions-a.uniqueImpressions || a.audience.localeCompare(b.audience))
  const sample=eligible[0]
  return sample ? {samples:[sample],baselines:{[sample.audience]:refs.find(b=>b.audience===sample.audience)}} : {samples:[],baselines:{}}
}

import { analyzeDistributionSamples } from './storyDistributionDailyAnalysis.service.js'
import { readLifecycleStates } from './storyDistributionLifecycleRead.service.js'
import { saveLifecycleUpdates } from './storyDistributionLifecycleWrite.service.js'
import { assessAudience } from './storyDistributionAudiencePolicy.service.js'
let pending=false
export async function executeVerifiedLifecycle({samples=[],baselines={}}={}) {
 const result={evaluated:0,proposed:0,saved:0}
 if(process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED!=='true') return {...result,disabled:true}
 if(pending) return {...result,busy:true}
 if(!Array.isArray(samples)||samples.length>100) throw Error('INVALID_VERIFIED_SAMPLES')
 // Observational delivery is incomplete: allow positive evidence only.
 const verified=samples.filter(s=>assessAudience(s,baselines[s?.audience])==='good')
 if(!verified.length) return {...result,reason:'NO_VERIFIED_POSITIVE_EVIDENCE'}
 pending=true
 try {
  const states=await readLifecycleStates([...new Set(verified.map(s=>s.storyId))])
  const updates=analyzeDistributionSamples({samples:verified,baselines,states,now:Date.now()})
  const write=await saveLifecycleUpdates(updates)
  return {evaluated:verified.length,proposed:updates.length,saved:write.saved}
 } finally {pending=false}
}

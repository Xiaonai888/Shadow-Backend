import { supabase } from '../config/supabase.js'
import { parseDistributionAnalysisQuery } from './storyDistributionAnalysisQuery.service.js'
import { selectVerifiedPair } from './storyDistributionVerifiedPair.service.js'
let pending=false
export async function readVerifiedPair({day,storyId}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storyId)) throw Error('INVALID_STORY_ID')
  const query=parseDistributionAnalysisQuery({day})
  if(pending) throw Error('ANALYSIS_BUSY')
  pending=true
  try {
    const args={p_day:query.day,p_story:storyId}
    const a=await supabase.rpc('shadow_distribution_cohort_baseline',args)
    if(a.error) throw a.error
    if(!Array.isArray(a.data)||a.data.length>8) throw Error('INVALID_COHORT_ROWS')
    if(!a.data.some(r=>r.complete===true)) return {samples:[],baselines:{}}
    const b=await supabase.rpc('shadow_distribution_independent_baseline',args)
    if(b.error) throw b.error
    return selectVerifiedPair({samples:a.data,baselines:b.data,day:query.day,storyId})
  } finally {pending=false}
}

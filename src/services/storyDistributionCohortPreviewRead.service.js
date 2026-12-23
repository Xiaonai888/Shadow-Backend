import { supabase } from '../config/supabase.js'
import { parseDistributionAnalysisQuery } from './storyDistributionAnalysisQuery.service.js'
import { previewCohorts } from './storyDistributionCohortPreview.service.js'
import { createCohortPreviewReader } from './storyDistributionCohortPreviewCache.service.js'
const read=createCohortPreviewReader(async ({day,storyId})=>{
 const args={p_day:day,p_story:storyId}
 const a=await supabase.rpc('shadow_distribution_cohort_baseline',args)
 if(a.error)throw a.error
 const b=await supabase.rpc('shadow_distribution_independent_baseline',args)
 if(b.error)throw b.error
 return {day,storyId,rows:previewCohorts(a.data,b.data),mode:'report_only',saved:0}
})
export function readCohortPreview({day,storyId}) {
 const query=parseDistributionAnalysisQuery({day})
 return read({day:query.day,storyId})
}

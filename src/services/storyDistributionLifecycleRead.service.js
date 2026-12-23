import { supabase } from '../config/supabase.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function readLifecycleStates(ids) {
 if (!Array.isArray(ids) || ids.length > 100 || ids.some(id=>typeof id!=='string'||!UUID.test(id))) throw new Error('INVALID_LIFECYCLE_IDS');
 if (!ids.length) return {};
 const {data,error}=await supabase.from('story_distribution_lifecycle_state').select('story_id,state').in('story_id',[...new Set(ids)]).limit(100);
 if(error) throw error;
 return Object.fromEntries((data||[]).map(row=>[row.story_id,row.state]));
}

import { supabase } from '../config/supabase.js';
export async function writeDistributionBatch({actorKey, day, events}) {
  const rows = events.map(event => ({...event, actor_key:actorKey, event_date:day}));
  const {error} = await supabase.from('story_distribution_exposure_events').upsert(rows, {
    onConflict:'event_date,actor_key,story_id,action', ignoreDuplicates:true,
  });
  if (error) throw error;
  return rows.length;
}

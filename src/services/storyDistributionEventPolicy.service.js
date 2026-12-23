export const MAX_BATCH = 100;
export const MAX_BODY_BYTES = 24000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function normalizeDistributionBatch(events) {
  if (!Array.isArray(events) || !events.length || events.length > MAX_BATCH) throw new Error('INVALID_BATCH');
  const unique = new Map();
  for (const event of events) {
    if (!event || typeof event.storyId !== 'string' || !UUID.test(event.storyId) || !['impression','click'].includes(event.action) || event.section !== 'you_might_like') throw new Error('INVALID_EVENT');
    const story_id = event.storyId.toLowerCase();
    unique.set(`${story_id}:${event.action}`, {story_id, action:event.action, section_key:event.section});
  }
  return [...unique.values()];
}

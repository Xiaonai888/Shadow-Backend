import jwt from 'jsonwebtoken';
import { normalizeDistributionBatch, MAX_BODY_BYTES } from '../services/storyDistributionEventPolicy.service.js';
import { writeDistributionBatch } from '../services/storyDistributionEventWrite.service.js';
import { distributionAnalyticsDay } from '../services/storyDistributionAnalyticsPolicy.service.js';
import { distributionCohort } from '../services/storyDistributionCohort.service.js';
function actor(req) {
  const auth = req.headers.authorization;
  if (auth) {
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ') || !process.env.JWT_SECRET) return null;
    try {
      const decoded = jwt.verify(auth.slice(7), process.env.JWT_SECRET);
      return decoded?.type === 'reader' && decoded.user_id ? `user:${decoded.user_id}` : null;
    } catch { return null; }
  }
  const id = req.headers['x-shadow-visitor-id'];
  return typeof id === 'string' && /^[A-Za-z0-9._:-]{8,160}$/.test(id) ? `visitor:${id}` : null;
}
export async function trackStoryDistributionBatch(req,res) {
  res.set('Cache-Control','private, no-store');
  const actorKey = actor(req);
  if (!actorKey) return res.status(401).json({ok:false,code:'IDENTITY_REQUIRED'});
  let events;
  try {
    if (Buffer.byteLength(JSON.stringify(req.body ?? null)) > MAX_BODY_BYTES) return res.status(413).json({ok:false,code:'BATCH_TOO_LARGE'});
    events = normalizeDistributionBatch(req.body?.events);
  } catch { return res.status(400).json({ok:false,code:'INVALID_BATCH'}); }
  try {
    const day = distributionAnalyticsDay();
    const acknowledged = await writeDistributionBatch({actorKey,day,events});
    return res.status(200).json({
  ok: true,
  day,
  acknowledged,
  audience: distributionCohort(
    actorKey,
    process.env.SHADOW_DISTRIBUTION_COHORT_SECRET
  ),
});
  } catch(error) {
    if (error.code === '23503') return res.status(400).json({ok:false,code:'INVALID_STORY'});
    console.error('DISTRIBUTION_BATCH_WRITE_FAILED',error.code || 'UNKNOWN');
    return res.status(503).json({ok:false,code:'DISTRIBUTION_UNAVAILABLE'});
  }
}

import { deliveryIdentity } from './distributionDeliveryIdentity.js';
import { saveDistributionAudience } from './distributionAudience.js';

export async function sendDistributionBatch(events, headers) {
  const identity = deliveryIdentity();

  const base = (
    import.meta.env.VITE_API_URL ||
    (
      ['localhost', '127.0.0.1'].includes(window.location.hostname)
        ? 'http://localhost:5000'
        : 'https://shadow-backend-kucw.onrender.com'
    )
  ).replace(/\/$/, '');

  const response = await fetch(
    `${base}/api/visitors/story-distribution-batch`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ events }),
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(10000),
    }
  );

  if (!response.ok) return false;

  const body = await response.json();

  const accepted =
    body.ok === true &&
    Number.isInteger(body.acknowledged) &&
    body.acknowledged >= 0 &&
    body.acknowledged <= events.length;

  if (!accepted) return false;

  const current = deliveryIdentity();

  if (
    identity &&
    current?.scope === identity.scope &&
    identity.headers.Authorization === headers.Authorization &&
    identity.headers['x-shadow-visitor-id'] ===
      headers['x-shadow-visitor-id'] &&
    typeof body.audience === 'string'
  ) {
    saveDistributionAudience(
      body.audience,
      identity.scope
    );
  }

  return true;
}

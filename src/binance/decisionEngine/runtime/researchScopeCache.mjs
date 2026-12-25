// In-memory, per-runtime cache. Never use as execution authority.
export function createResearchScopeCache({clock=Date.now,ttlMs=5000}={}) {
 if(!Number.isInteger(ttlMs)||ttlMs<1||ttlMs>5000) throw Error('INVALID_TTL');
 let entry=null;
 return Object.freeze({clear(){entry=null;},put(scope){entry={at:clock(),scope:structuredClone(scope)};},get(){const now=clock();if(!entry||!Number.isSafeInteger(now)||!Number.isSafeInteger(entry.at)||now<entry.at||now-entry.at>=ttlMs){entry=null;return null;}return structuredClone(entry.scope);}});
}

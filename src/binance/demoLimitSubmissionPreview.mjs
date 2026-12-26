// Read-only review. It never yields an execution, retry or release permit.
const held = status => Object.freeze({
  status, executionAllowed:false, retryAllowed:false, releaseAllowed:false,
});

export function createLimitSubmissionPreview({boundary,read,enabled=()=>false}={}) {
  if (typeof boundary?.inspect !== 'function' || typeof read !== 'function' ||
      typeof enabled !== 'function') throw Error('INVALID_DEPENDENCY');
  return async draft => {
    try {
      if (enabled() !== true) return held('DISABLED');
      const copy = structuredClone(draft);
      const row = await read(copy);
      if (enabled() !== true) return held('DISABLED');
      const result = boundary.inspect(copy, row);
      // Boundary inspection must be synchronous and explicitly refuse execution.
      // A Promise or any missing/true permission is not a review.
      if (result?.status !== 'LIMIT_PAYLOAD_VERIFIED_HELD' ||
          result.executionAllowed !== false ||
          typeof result?.then === 'function') {
        return held('RECONCILIATION_REQUIRED');
      }
      if (enabled() !== true) return held('DISABLED');
      return held('READY_FOR_MANUAL_REVIEW');
    } catch {
      return held('RECONCILIATION_REQUIRED');
    }
  };
}

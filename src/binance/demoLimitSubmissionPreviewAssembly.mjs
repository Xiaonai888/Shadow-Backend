import {createDemoLimitExecutionBoundaryAssembly} from './demoLimitExecutionBoundaryAssembly.mjs';
import {readStagingTimeoutRow} from './demoStagingTimeoutQuery.mjs';
import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';
import {createLimitSubmissionPreview} from './demoLimitSubmissionPreview.mjs';

// Owner-gated isolated staging preview; never builds a live execution runner.
export function createLimitSubmissionPreviewAssembly({
  accountId,query,enabled=()=>false,isolatedStaging=()=>false,
}={}) {
  if (typeof query !== 'function' || typeof enabled !== 'function' ||
      typeof isolatedStaging !== 'function') throw Error('INVALID_DEPENDENCY');
  const active = () => enabled() === true && isolatedStaging() === true;
  const boundary = createDemoLimitExecutionBoundaryAssembly({
    accountId, enabled:active, isolatedStaging,
  });
  return createLimitSubmissionPreview({
    enabled:active,
    boundary,
    read:async draft => {
      const normalized = normalizeStagingTimeoutDraft(draft, accountId);
      // Account and order ID always derive from the original trusted draft.
      // Never create another ID to recover an ambiguous database write.
      return readStagingTimeoutRow(query,normalized.accountId,normalized.id);
    },
  });
}

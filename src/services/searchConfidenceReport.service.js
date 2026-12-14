import { evaluateSearchConfidence } from './searchConfidence.service.js'

// Display/diagnostics only: a bounded result page is not proof that the
// entire search completed. Never use this report as an AI authorization.
export function searchConfidenceFields(keyword, rows, { scope = 'story', otherResults = false } = {}) {
  if (typeof keyword !== 'string' || !keyword.trim()) return {}
  try {
    const r = evaluateSearchConfidence(keyword, rows)
    const usable = r.level === 'high' || r.level === 'medium'
    return { search_confidence: {
      scope, coverage: 'visible_page',
      level: usable ? r.level : 'unknown',
      observed_level: r.level,
      reason: usable ? r.reason : otherResults ? 'other_results_present' : 'page_not_exhaustive',
      top_score: r.topScore, runner_up_score: r.runnerUpScore,
      metadata_score: r.metadataScore, candidate_count: r.candidateCount,
      eligible_for_ai: false,
    } }
  } catch {
    return { search_confidence: { scope, coverage: 'visible_page', level: 'unknown', reason: 'evaluation_unavailable', eligible_for_ai: false } }
  }
}

export function discoverSearchConfidenceFields(keyword, type, sections) {
  if (!['all','stories'].includes(type)) return {}
  const otherResults = ['readers','pages','pdfs','posts','other_language_stories'].some(key => Array.isArray(sections?.[key]) && sections[key].length > 0)
  return searchConfidenceFields(keyword, sections?.stories, { scope: 'discover', otherResults })
}

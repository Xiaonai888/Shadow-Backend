import { actionError } from './actionApproval.js'
import { isDay, cambodiaDay } from './growthConfig.js'

const FIELDS = new Set(['active_readers','registrations','new_readers',
  'returning_readers','recovered_readers'])
const DAY_MS = 86400000
const getDay = day => Date.parse(`${day}T00:00:00Z`)

function validatePeriod(value, stage) {
  if (!value || !isDay(value.start) || !isDay(value.end) ||
      value.start > value.end || !Number.isSafeInteger(value.observed_days) ||
      !Number.isSafeInteger(value.expected_days) ||
      value.expected_days !== 7 || value.observed_days < 0 ||
      value.observed_days > value.expected_days ||
      !(value.mean === null && value.observed_days < 7) &&
      (!Number.isFinite(value.mean) || value.mean < 0 || value.mean > 1000000) ||
      Math.round((getDay(value.end)-getDay(value.start))/DAY_MS) !== 6)
    throw actionError('GROWTH_INVALID_EVIDENCE',stage)
  return value
}

// This is a directional observational signal. It cannot prove that the
// approved action caused any improvement. Do not mark problems resolved here.
export function evaluateSolution({ metric, baseline, after, workStartedAt, workCompletedAt, now=Date.now(), expectedImprovementPercent=10 }) {
  if (!FIELDS.has(metric) || expectedImprovementPercent !== 10)
    throw actionError('GROWTH_INVALID_VERIFICATION_METRIC','verification')
  const before = validatePeriod(baseline,'verification')
  const current = validatePeriod(after,'verification')
  if (getDay(current.start) <= getDay(before.end))
    throw actionError('GROWTH_EVIDENCE_OVERLAP','verification')
  const started = Date.parse(workStartedAt), completed = Date.parse(workCompletedAt)
  if (!Number.isFinite(started) || !Number.isFinite(completed) || completed < started)
    throw actionError('GROWTH_VERIFICATION_NOT_READY','verification')
  if (before.end >= cambodiaDay(started) || current.start <= cambodiaDay(completed) ||
      current.end >= cambodiaDay(now))
    throw actionError('GROWTH_VERIFICATION_OUT_OF_PERIOD','verification')
  const adequate = before.observed_days === 7 && current.observed_days === 7 && before.mean >= 10
  const change = before.mean === 0 ? null : Math.round(((current.mean/before.mean)-1)*10000)/100
  const result = !adequate ? 'inconclusive'
    : change >= 10 ? 'observed_improvement' : 'no_observed_improvement'
  return Object.freeze({
    definition:'observed_signal_not_causal_proof', metric,
    baseline_start:before.start,baseline_end:before.end,
    after_start:current.start,after_end:current.end,
    baseline_mean:before.observed_days===7?before.mean:null,
    after_mean:current.observed_days===7?current.mean:null,
    observed_days:before.observed_days+current.observed_days,
    change_percent:adequate?change:null,
    result,
  })
}

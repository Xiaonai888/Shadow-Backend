import { createSystemUsageSummaryBackfillQueue } from './systemUsageSummaryBackfillQueue.service.js'
import { refreshSystemUsageDailySummary } from './systemUsageDailySummaryRefresh.service.js'

const queue = createSystemUsageSummaryBackfillQueue({
  async refresh(options) {
    const result = await refreshSystemUsageDailySummary(options)
    if (result.status === 'missing') {
      console.warn('SYSTEM_USAGE_DAILY_SUMMARY_MISSING:', {
        day: options.day,
        reason: 'No verified archive windows were found for this day.',
      })
    }
    return result
  },
  onError(day, error) {
    console.error('SYSTEM_USAGE_DAILY_SUMMARY_REFRESH_ERROR:', {
      day,
      reason: String(error?.message || error).slice(0, 240),
      code: String(error?.cause?.code || error?.code || 'UNKNOWN').slice(0, 48),
    })
  },
})

export const enqueueSystemUsageSummaryBackfill = queue.enqueue
export const processSystemUsageSummaryBackfill = queue.tick

import { supabase } from '../config/supabase.js'
import { getSystemUsageSnapshot } from './systemUsageMonitor.service.js'
import { createSystemUsageHistoryCache } from './systemUsageHistoryCache.service.js'
import { buildSystemUsageHistorySummary } from './systemUsageHistorySummary.service.js'

// Separate cache namespace and a small budget; never reuse summary as detail.
export const getSystemUsageHistorySummary = createSystemUsageHistoryCache({
  maxEntries: 4,
  maxBytes: 512 * 1024,
  load: options => buildSystemUsageHistorySummary(options, {
    client: supabase,
    readLive: ({from,to}) => getSystemUsageSnapshot({completedMinutesOnly:true,from,to}).recent_minutes || [],
  }),
})

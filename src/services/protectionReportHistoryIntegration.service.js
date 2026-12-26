import { supabase } from '../config/supabase.js'
import { getClosedProtectionReport } from './protectionReport.service.js'
import { createProtectionHistoryStore } from './protectionReportHistoryStore.service.js'
import { createProtectionHistoryRuntime } from './protectionReportHistoryRuntime.service.js'
export const historyEnabled = () => process.env.SHADOW_PROTECTION_HISTORY_ENABLED === 'true'
const runtime = createProtectionHistoryRuntime({store:createProtectionHistoryStore(supabase),enabled:historyEnabled,readClosedWindow:getClosedProtectionReport})
export const protectionHistory = runtime

import { historyRange } from '../services/protectionReportHistoryModel.service.js'
import { protectionHistory, historyEnabled } from '../services/protectionReportHistoryIntegration.service.js'
export async function getAdminProtectionHistory(req,res) {
  res.set('Cache-Control','private, no-store')
  if (!historyEnabled()) return res.status(503).json({ok:false,code:'PROTECTION_HISTORY_DISABLED'})
  let range
  try { range=historyRange({from:req.query.from,to:req.query.to}) }
  catch { return res.status(400).json({ok:false,code:'PROTECTION_HISTORY_INVALID_RANGE'}) }
  try { return res.json({ok:true,report:await protectionHistory.readHistory(range)}) }
  catch { return res.status(503).json({ok:false,code:'PROTECTION_HISTORY_READ_FAILED'}) }
}

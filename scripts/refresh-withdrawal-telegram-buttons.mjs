// Manual, bounded reconciliation after the payment feature is enabled.
// Does not approve, reject, transfer or settle any withdrawal.
import { supabase } from '../src/config/supabase.js'
import { notifyAuthorStoreWithdrawalStatus } from '../src/services/withdrawalTelegramReport.service.js'

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const idArg = process.argv.indexOf('--id')
const id = idArg !== -1 ? process.argv[idArg + 1] : null
const all = process.argv.includes('--batch-10')
if ((id && !UUID.test(id)) || (!id && !all) || (id && all)) {
  console.error('Usage: node scripts/refresh-withdrawal-telegram-buttons.mjs --id <withdrawal UUID>  OR  --batch-10')
  process.exit(2)
}
if (process.env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED !== 'true') {
  console.error('Feature not enabled. No Telegram messages were modified.')
  process.exit(2)
}
let query = supabase.from('author_store_withdrawal_telegram_reports')
  .select('withdrawal_id,message_id,delivery_state')
  .eq('delivery_state', 'sent')
  .limit(id ? 1 : 10)
if (id) query = query.eq('withdrawal_id', id)
const { data, error } = await query
if (error) throw error
if (!data?.length) {
  console.log('No mapped Telegram report found. Nothing changed.')
  process.exit(0)
}
let errors = 0
for (const report of data) {
  try {
    const result = await notifyAuthorStoreWithdrawalStatus({ id: report.withdrawal_id })
    console.log(report.withdrawal_id, result.edited ? 'updated' : result.reason)
  } catch (e) {
    errors++
    console.error(report.withdrawal_id, String(e?.message || e).slice(0, 160))
  }
}
if (errors) process.exitCode = 1

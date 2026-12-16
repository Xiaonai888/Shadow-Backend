// Run locally from Shadow-Backend root. No network or database operations.
// Default: show whether the integration can be applied. --apply writes only the controller.
import fs from 'node:fs'
const file = 'src/controllers/authorStore.controller.js'
const source = fs.readFileSync(file, 'utf8')
const imp = "import { notifyNewAuthorStoreWithdrawal, notifyAuthorStoreWithdrawalStatus } from '../services/withdrawalTelegramReport.service.js'"
if (source.includes(imp)) {
  console.log('Report integration already present; inspect before changing again.')
  process.exit(0)
}
const startNew = 'async function sendAuthorStoreWithdrawalAdminAlert(withdrawal, authorPage, paymentMethod) {'
const endNew = 'export async function createMyAuthorStoreWithdrawal(req, res) {'
const startStatus = 'async function sendAuthorStoreWithdrawalStatusAlert(withdrawal, nextStatus) {'
const endStatus = 'export async function updateAdminAuthorStoreWithdrawalStatus(req, res) {'
const oldNewCall = 'await sendAuthorStoreWithdrawalAdminAlert(data, authorPage, paymentMethod)'
const oldStatusCall = 'await sendAuthorStoreWithdrawalStatusAlert(updatedWithdrawal, nextStatus)'
function exactlyOne(s, needle) {
  if (s.split(needle).length !== 2) throw new Error('Controller differs from verified version: ' + needle)
}
for (const anchor of [startNew,endNew,startStatus,endStatus,oldNewCall,oldStatusCall]) exactlyOne(source, anchor)
function remove(s, start, end) {
  const a = s.indexOf(start), b = s.indexOf(end,a)
  if (a < 0 || b <= a) throw new Error('Invalid integration anchors')
  const body = s.slice(a,b)
  if (!body.includes('sendTelegramMessage(') || !body.includes('TELEGRAM_WITHDRAWAL_ADMIN_CHAT_ID')) throw new Error('Existing alert differs; do not overwrite')
  // Both verified old functions end immediately before the corresponding export.
  if (/\n(?:export |async function |function )/.test(body.slice(start.length))) throw new Error('Unexpected neighboring function')
  return s.slice(0,a) + s.slice(b)
}
let updated = remove(source,startNew,endNew)
updated = remove(updated,startStatus,endStatus)
updated = imp + '\n' + updated.replace(oldNewCall,'await notifyNewAuthorStoreWithdrawal(data, authorPage, financial.availableBalanceCents)').replace(oldStatusCall,'await notifyAuthorStoreWithdrawalStatus(updatedWithdrawal)')
if (updated.includes('sendAuthorStoreWithdrawalAdminAlert') || updated.includes('sendAuthorStoreWithdrawalStatusAlert')) throw new Error('Unexpected remaining references')
if (!updated.includes('financial.availableBalanceCents') || !fs.existsSync('src/services/withdrawalTelegramReport.service.js')) throw new Error('Missing finance snapshot or new service')
if (!process.argv.includes('--apply')) {
  console.log('Integration anchors match. Run with --apply to edit controller locally.')
} else {
  fs.writeFileSync(file,updated)
  console.log('Updated only ' + file + '. Review git diff before committing. No deploy performed.')
}

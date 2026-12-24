import fs from 'node:fs';
const path='src/services/withdrawalTelegramReport.service.js';
let s=fs.readFileSync(path,'utf8');
const marker="import { deliverWithdrawalQr } from '../telegramWithdrawal/qrDelivery.js'";
if(s.includes(marker)){console.log('Already installed');process.exit(0)}
const edits=[
["import { timingSafeEqual } from 'node:crypto'", "import { timingSafeEqual } from 'node:crypto'\n"+marker],
["nativeQr ? { text: '📷 View QR', callback_data: `wdqr:${withdrawal.id}` } : action('📷 View QR', 'qr')", "{ text: '📷 View QR', callback_data: `wdqr:${withdrawal.id}` }"],
["try { await edit(view) }\n        catch { await edit(buildWithdrawalQrView(latest, { withImage: false })) }", "try { await deliverWithdrawalQr(api, chat, latest) }\n        catch (error) { await api('sendMessage', { chat_id: chat, text: 'QR unavailable. Check the payment image and retry View QR.' }); console.error('WITHDRAWAL QR DELIVERY FAILED', { withdrawal_id: id, code: error?.code || error?.name || 'ERROR' }) }"]];
for(const [a,b] of edits){if(s.split(a).length!==2)throw Error('Source changed; stop and review: '+a.slice(0,80));s=s.replace(a,b)}
if(!process.argv.includes('--apply')){console.log('Anchors match; dry run only');process.exit(0)}
fs.writeFileSync(path,s);console.log('Updated QR delivery only. Review diff and update legacy QR tests before deploy.');

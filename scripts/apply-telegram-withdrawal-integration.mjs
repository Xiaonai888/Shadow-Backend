import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function once(source, needle, replacement, label) {
  if (!source.includes(needle)) throw Error(`Integration anchor missing: ${label}; original code has changed, no files were edited.`)
  if (source.split(needle).length !== 2) throw Error(`Integration anchor not unique: ${label}`)
  return source.replace(needle, replacement)
}

export function patchAuthorStoreRoutes(source) {
  if (source.includes("import miniAppShell from '../telegramWithdrawal/miniAppShell.routes.js'")) {
    if (!source.includes("router.use('/telegram/withdrawal-miniapp', miniAppShell)")) throw Error('Partial withdrawal-miniapp route installation')
    return source
  }
  let code = once(source,
    "import authorStoreCustomDeliveryRoutes from './authorStoreCustomDelivery.routes.js'",
    "import authorStoreCustomDeliveryRoutes from './authorStoreCustomDelivery.routes.js'\nimport miniAppShell from '../telegramWithdrawal/miniAppShell.routes.js'",
    'author-store route import')
  code = once(code,
    "router.post(\n  '/telegram/withdrawal-webhook',",
    "router.use('/telegram/withdrawal-miniapp', miniAppShell)\nrouter.post(\n  '/telegram/withdrawal-webhook',",
    'author-store Mini App mount')
  return code
}

export function patchTelegramReport(source) {
  if (source.includes("import { withdrawalMiniAppActions } from '../telegramWithdrawal/reportActions.js'")) {
    if (!source.includes('const miniAppRows = withdrawalMiniAppActions(withdrawal)') || !source.includes('await deliverWithdrawalQr(api, chat, latest)')) throw Error('Partial Telegram withdrawal report installation')
    return source
  }
  let code = once(source,
    "import { supabase } from '../config/supabase.js'",
    "import { supabase } from '../config/supabase.js'\nimport { withdrawalMiniAppActions } from '../telegramWithdrawal/reportActions.js'\nimport { deliverWithdrawalQr } from '../telegramWithdrawal/qrDelivery.js'",
    'Telegram report imports')
  code = once(code,
    "return process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_ENABLED === 'true' && Boolean(webhookSecret())",
    "return (process.env.TELEGRAM_WITHDRAWAL_NATIVE_QR_ENABLED === 'true' || process.env.TELEGRAM_WITHDRAWAL_PAYMENT_ENABLED === 'true') && Boolean(webhookSecret())",
    'native Telegram QR feature gate')
  const oldButtons = `  if (status === 'in_review') keyboard.push([action('✅ Approve', 'approve'), action('❌ Reject', 'reject')])
  if (status === 'approved') {
    keyboard.push([action('💳 Record Payment', 'payment')])
    if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) keyboard.push([action('❌ Reject', 'reject')])
  }`
  const newButtons = `  const miniAppRows = withdrawalMiniAppActions(withdrawal)
  if (miniAppRows !== null) {
    keyboard.push(...miniAppRows)
  } else {
    // Legacy mode remains available until the secured Telegram payment feature is enabled.
    if (status === 'in_review') keyboard.push([action('✅ Approve', 'approve'), action('❌ Reject', 'reject')])
    if (status === 'approved') {
      keyboard.push([action('💳 Record Payment', 'payment')])
      if (!withdrawal.paid_transaction_id && !withdrawal.paid_at && !withdrawal.paid_proof_url) keyboard.push([action('❌ Reject', 'reject')])
    }
  }`
  code = once(code, oldButtons, newButtons, 'report action buttons')
  const oldQR = `      const view = action === 'wdqr' ? buildWithdrawalQrView(latest) : null
      if (view) {
        try { await edit(view) }
        catch { await edit(buildWithdrawalQrView(latest, { withImage: false })) }
      } else {
        await edit(buildWithdrawalTelegramReport(latest, snapshot, { nativeQr: true }))
      }`
  const newQR = `      if (action === 'wdqr') {
        // Telegram Bot API supports sendPhoto, not rich_message in editMessageText.
        // Keep the original report intact; admins can long-press to save the photo.
        await deliverWithdrawalQr(api, chat, latest)
      } else {
        await edit(buildWithdrawalTelegramReport(latest, snapshot, { nativeQr: true }))
      }`
  code = once(code, oldQR, newQR, 'native QR photo handler')
  return code
}

export function install(root = process.cwd()) {
  const files = [
    ['src/routes/authorStore.routes.js', patchAuthorStoreRoutes],
    ['src/services/withdrawalTelegramReport.service.js', patchTelegramReport],
  ].map(([name, patch]) => {
    const pathname = resolve(root, name)
    const original = readFileSync(pathname, 'utf8')
    return { pathname, original, updated: patch(original) }
  })
  const changed = files.filter(x => x.original !== x.updated)
  if (!changed.length) return { changed: 0, files: [] }
  const written = []
  try {
    for (const f of changed) {
      const tmp = `${f.pathname}.telegram-withdrawal.tmp`
      writeFileSync(tmp, f.updated, { encoding: 'utf8', flag: 'wx' })
      renameSync(tmp, f.pathname)
      written.push(f)
    }
    return { changed: changed.length, files: changed.map(x => x.pathname) }
  } catch (e) {
    for (const f of written.reverse()) writeFileSync(f.pathname, f.original, 'utf8')
    for (const f of changed) { try { unlinkSync(`${f.pathname}.telegram-withdrawal.tmp`) } catch {} }
    throw e
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = install(resolve(process.argv[2] || process.cwd()))
    console.log(result.changed ? `Telegram withdrawal integration complete: ${result.files.join(', ')}` : 'Already integrated: no changes')
  } catch (error) {
    console.error(`WITHDRAWAL INTEGRATION ABORTED: ${error.message}`)
    process.exitCode = 1
  }
}

import { mountWithdrawalPayment } from './paymentView.js'
import { compressReceipt, uploadReceiptDirect } from './receiptImage.js'
import { parseWithdrawalStart } from './miniAppStart.js'

const root = document.getElementById('withdrawal-root')
const tg = window.Telegram?.WebApp

async function request(name, id, mode, data = {}, token = '') {
  const headers = { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': tg.initData }
  if (token) headers['X-Telegram-Withdrawal-Access'] = token
  let response
  try {
    response = await fetch(new URL(`./api/${name}`, document.baseURI), {
      method: 'POST', credentials: 'omit', cache: 'no-store', headers,
      body: JSON.stringify({ id, mode, ...data }),
    })
  } catch { throw Error(`${name}: Network unavailable. Check payment state before retrying.`) }
  const json = await response.json().catch(() => null)
  if (!response.ok || json?.ok !== true) throw Error(`${name}: ${json?.message || `Request failed (${response.status})`}`)
  return json
}

async function main() {
  if (!tg?.initData || !tg?.initDataUnsafe?.start_param) throw Error('Open this form using the Telegram withdrawal button.')
  tg.ready()
  tg.expand()
  const { id, mode } = parseWithdrawalStart(tg.initDataUnsafe.start_param)
  const context = await request('context', id, mode)
  if (context.withdrawal?.id !== id) throw Error('Withdrawal data does not match the Telegram link.')
  root.replaceChildren()
  let processing = false
  async function unlock(pin) {
    const auth = await request('unlock', id, mode, { passkey_pin: pin })
    if (!auth?.access_token) throw Error('Passkey verification did not return access.')
    return auth.access_token
  }
  mountWithdrawalPayment(root, {
    withdrawal: context.withdrawal, mode,
    compressImage: file => compressReceipt(file), close: () => tg.close(),
    rejectWithdrawal: async ({ reason, pin }) => {
      if (processing) throw Error('Payment operation already processing.')
      processing = true
      try { return await request('reject', id, mode, { reason }, await unlock(pin)) }
      finally { processing = false }
    },
    submitPayment: async ({ receipt, reference, note, transferred, pin }) => {
      if (processing) throw Error('Payment operation already processing.')
      processing = true
      try {
        if (!transferred) throw Error('Confirm the completed bank transfer first.')
        const access = await unlock(pin)
        const prepared = await request('prepare', id, mode, { reference, transferred: true }, access)
        if (prepared.status === 'paid') return prepared
        if (!prepared.receipt_saved) {
          if (!receipt) throw Error('Receipt required. Do not make another bank transfer.')
          await uploadReceiptDirect(receipt, {
            prepare: args => request('receipt/init', id, mode, args, access),
            finalize: args => request('receipt/finalize', id, mode, args, access),
          })
        }
        // Existing Paid controller independently verifies the same Owner PIN.
        return await request('confirm', id, mode, { note, passkey_pin: pin }, access)
      } finally { processing = false }
    },
  })
}
main().catch(error => { root.textContent = error?.message || 'Unable to open Telegram payment.' })

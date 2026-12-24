// Browser UI only. No withdrawal status or balance is ever changed locally.
export function mountWithdrawalPayment(root, {
  withdrawal: w, mode, submitPayment, rejectWithdrawal, close, compressImage,
}) {
  if (!['approve', 'reject'].includes(mode) || !w?.id) throw Error('Invalid withdrawal form.')
  const dialog = document.createElement('div')
  dialog.className = 'wd-overlay'
  dialog.innerHTML = `<section class="wd-dialog" role="dialog" aria-modal="true" aria-labelledby="wd-title">
    <form>
      <div class="wd-icon" aria-hidden="true">${mode === 'reject' ? '⚠' : '✓'}</div>
      <h2 id="wd-title">${mode === 'reject' ? 'Reject Withdrawal?' : 'Approve Withdrawal'}</h2>
      <div class="wd-details"></div><div class="wd-fields"></div>
      <p class="wd-error" role="alert"></p>
      <button class="wd-primary" type="submit">${mode === 'reject' ? 'Confirm Rejection' : 'Submit Payment'}</button>
      <button class="wd-cancel" type="button">Cancel</button>
    </form></section>`
  root.append(dialog)
  const form = dialog.querySelector('form')
  const details = dialog.querySelector('.wd-details')
  const fields = dialog.querySelector('.wd-fields')
  const error = dialog.querySelector('.wd-error')
  const primary = dialog.querySelector('.wd-primary')
  const cancel = dialog.querySelector('.wd-cancel')
  let file = null, preview = '', busy = false, disposed = false, ticket = 0
  const add = (title, value) => {
    const row = document.createElement('div')
    row.className = 'wd-row'
    const label = document.createElement('span')
    const strong = document.createElement('strong')
    label.textContent = title
    strong.textContent = value ?? '—'
    row.append(label, strong)
    details.append(row)
  }
  add('Author', w.author_name)
  add('Amount', `$${Number(w.amount_usd).toFixed(2)}`)
  if (mode === 'reject') {
    fields.innerHTML = `<p class="wd-warning">This action rejects the request. The existing withdrawal system will release the reserved balance only after a confirmed rejection.</p>
      <label>Rejection reason<textarea name="reason" maxlength="1000" required placeholder="Explain why this request is rejected"></textarea></label>`
  } else {
    add('Username', w.author_username ? `@${String(w.author_username).replace(/^@+/, '')}` : '—')
    add('Bank', w.bank_name)
    add('Account name', w.account_name)
    if (w.account_number) add('Account number', w.account_number)
    add('Requested', w.requested_at || '—')
    if (w.qr_image_url) {
      try {
        const url = new URL(w.qr_image_url)
        if (url.protocol === 'https:' && !url.username && !url.password) {
          const image = document.createElement('img')
          image.className = 'wd-qr'
          image.alt = 'Author payment QR'
          image.src = url.href
          details.prepend(image)
        }
      } catch { /* Missing QR is allowed for account-only payment. */ }
    }
    fields.innerHTML = `<label>Bank transfer reference<input name="reference" maxlength="120" placeholder="Optional"></label>
      <label class="wd-check"><input type="checkbox" name="transferred" required> I have already transferred the money.</label>
      <label>Payment receipt ${w.receipt_saved ? '(already saved)' : '*'}</label>
      <div class="wd-drop" tabindex="0" role="button">Click to upload or drag &amp; drop<br><small>PNG, JPEG, WebP · Ctrl/Cmd + V</small></div>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
      <img class="wd-preview" alt="Receipt preview" hidden>
      <button class="wd-remove" type="button" hidden>Remove image</button>
      <label>Note (optional)<textarea name="note" maxlength="500"></textarea></label>`
  }
  const pinLabel = document.createElement('label')
  pinLabel.textContent = 'Owner Passkey (6 digits)'
  const pinField = document.createElement('input')
  pinField.type = 'password'
  pinField.name = 'passkey_pin'
  pinField.required = true
  pinField.autocomplete = 'off'
  pinField.inputMode = 'numeric'
  pinField.pattern = '[0-9]{6}'
  pinField.minLength = 6
  pinField.maxLength = 6
  pinField.placeholder = '••••••'
  pinField.style.cssText = 'display:block;width:100%;box-sizing:border-box;border:1px solid #ddd;border-radius:10px;padding:12px;margin-top:8px;font:inherit'
  pinLabel.append(pinField)
  fields.append(pinLabel)
  const closeForm = () => {
    disposed = true
    ticket++
    document.removeEventListener('paste', onPaste)
    if (preview) URL.revokeObjectURL(preview)
    dialog.remove()
  }
  const exit = () => { if (!busy) { closeForm(); close?.() } }
  cancel.onclick = exit

  async function choose(candidate) {
    if (busy || !candidate) return
    const current = ++ticket
    file = null
    primary.disabled = true
    error.textContent = ''
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(candidate.type)) throw Error('Use a PNG, JPEG or WebP receipt.')
      const processed = compressImage ? await compressImage(candidate) : candidate
      if (disposed || ticket !== current) return
      if (!processed || !['image/png', 'image/jpeg', 'image/webp'].includes(processed.type)) throw Error('Receipt format is invalid.')
      file = processed
      if (preview) URL.revokeObjectURL(preview)
      preview = URL.createObjectURL(file)
      const image = fields.querySelector('.wd-preview')
      image.src = preview
      image.hidden = false
      fields.querySelector('.wd-remove').hidden = false
    } catch (e) {
      if (!disposed && ticket === current) error.textContent = e?.message || 'Unable to read receipt.'
    } finally {
      if (!disposed && ticket === current) primary.disabled = false
    }
  }
  function onPaste(e) {
    if (mode !== 'approve' || busy || disposed) return
    const item = [...(e.clipboardData?.items || [])].find(x => x.kind === 'file' && x.type.startsWith('image/'))
    if (item) { e.preventDefault(); void choose(item.getAsFile()) }
  }
  if (mode === 'approve') {
    const drop = fields.querySelector('.wd-drop')
    const picker = fields.querySelector('input[type=file]')
    drop.onclick = () => { if (!busy) picker.click() }
    drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.click() } }
    drop.ondragover = e => e.preventDefault()
    drop.ondrop = e => { e.preventDefault(); void choose(e.dataTransfer?.files?.[0]) }
    picker.onchange = () => { void choose(picker.files?.[0]); picker.value = '' }
    fields.querySelector('.wd-remove').onclick = () => {
      if (busy) return
      ticket++
      file = null
      if (preview) URL.revokeObjectURL(preview)
      preview = ''
      fields.querySelector('.wd-preview').hidden = true
      fields.querySelector('.wd-remove').hidden = true
    }
    document.addEventListener('paste', onPaste)
  }
  form.onsubmit = async e => {
    e.preventDefault()
    if (busy || disposed) return
    error.textContent = ''
    const values = new FormData(form)
    const pin = String(values.get('passkey_pin') || '')
    if (!/^\d{6}$/.test(pin)) { error.textContent = 'Enter your 6-digit Owner Passkey.'; return }
    if (mode === 'approve' && !file && !w.receipt_saved) { error.textContent = 'Upload the bank receipt first.'; return }
    const reason = String(values.get('reason') || '').trim()
    if (mode === 'reject' && !reason) { error.textContent = 'Enter the rejection reason.'; return }
    busy = true
    primary.disabled = cancel.disabled = true
    primary.textContent = 'Processing…'
    try {
      const result = mode === 'reject'
        ? await rejectWithdrawal({ withdrawalId: w.id, reason, pin })
        : await submitPayment({ withdrawalId: w.id, receipt: file,
          reference: String(values.get('reference') || '').trim(), note: String(values.get('note') || '').trim(),
          transferred: values.get('transferred') === 'on', pin })
      if (result?.status !== (mode === 'reject' ? 'rejected' : 'paid')) {
        throw Error('The server has not confirmed completion. Check payment status before retrying.')
      }
      pinField.value = ''
      form.replaceChildren()
      const success = document.createElement('h2')
      success.textContent = mode === 'reject' ? '✓ Withdrawal Rejected' : '✓ Payment Successful!'
      form.append(success)
      setTimeout(() => { closeForm(); close?.() }, 3000)
    } catch (e) {
      pinField.value = ''
      error.textContent = e?.message || 'Unable to confirm payment. Do not transfer money again.'
      busy = false
      primary.disabled = cancel.disabled = false
      primary.textContent = mode === 'reject' ? 'Confirm Rejection' : 'Submit Payment'
    }
  }
  return exit
}

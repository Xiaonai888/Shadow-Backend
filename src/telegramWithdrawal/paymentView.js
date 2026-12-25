// Browser UI only. No withdrawal status or balance is ever changed locally.
export function mountWithdrawalPayment(root, {
  withdrawal: w, mode, submitPayment, rejectWithdrawal, close, compressImage,
}) {
  if (!['approve', 'reject'].includes(mode) || !w?.id) throw Error('Invalid withdrawal form.')
  // Build DOM nodes directly; withdrawal text is never interpreted as HTML.
  const element = (tag, props = {}, text) => {
    const node = document.createElement(tag)
    Object.assign(node, props)
    if (text !== undefined) node.textContent = text
    return node
  }
  const dialog = element('div', { className: 'wd-overlay' })
  const section = element('section', { className: 'wd-dialog' })
  section.setAttribute('role', 'dialog')
  section.setAttribute('aria-modal', 'true')
  section.setAttribute('aria-labelledby', 'wd-title')
  const form = element('form')
  const icon = element('div', { className: 'wd-icon' }, mode === 'reject' ? '⚠' : '✓')
  icon.setAttribute('aria-hidden', 'true')
  const title = element('h2', { id: 'wd-title' }, mode === 'reject' ? 'Reject Withdrawal?' : 'Approve Withdrawal')
  const details = element('div', { className: 'wd-details' })
  const fields = element('div', { className: 'wd-fields' })
  const error = element('p', { className: 'wd-error' })
  error.setAttribute('role', 'alert')
  const primary = element('button', { className: 'wd-primary', type: 'submit' }, mode === 'reject' ? 'Confirm Rejection' : 'Submit Payment')
  const cancel = element('button', { className: 'wd-cancel', type: 'button' }, 'Cancel')
  form.append(icon, title, details, fields, error, primary, cancel)
  section.append(form)
  dialog.append(section)
  root.append(dialog)
  let drop, picker, receiptPreview, removeImage
  const labeled = (text, control) => {
    const label = element('label', {}, text)
    label.append(control)
    return label
  }
  let file = null, busy = false, disposed = false, ticket = 0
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
    fields.append(
      element('p', { className: 'wd-warning' }, 'This action rejects the request. The existing withdrawal system will release the reserved balance only after a confirmed rejection.'),
      labeled('Rejection reason', element('textarea', { name: 'reason', maxLength: 1000, required: true, placeholder: 'Explain why this request is rejected' })),
    )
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
    const reference = labeled('Bank transfer reference', element('input', { name: 'reference', maxLength: 120, placeholder: 'Optional' }))
    const transferred = element('label', { className: 'wd-check' })
    transferred.append(
      element('input', { type: 'checkbox', name: 'transferred', required: true }),
      ' I have already transferred the money.',
    )
    const receiptLabel = element('label', {}, w.receipt_saved ? 'Payment receipt (already saved)' : 'Payment receipt *')
    drop = element('div', { className: 'wd-drop', tabIndex: 0 }, 'Click to upload or drag & drop')
    drop.setAttribute('role', 'button')
    drop.append(element('br'), element('small', {}, 'PNG, JPEG, WebP · Ctrl/Cmd + V'))
    picker = element('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true })
    // Render receipt pixels without assigning a DOM URL.
    receiptPreview = document.createElement('canvas')
    receiptPreview.className = 'wd-preview'
    receiptPreview.setAttribute('role', 'img')
    receiptPreview.setAttribute('aria-label', 'Receipt preview')
    receiptPreview.style.maxWidth = '100%'
    receiptPreview.style.height = 'auto'
    receiptPreview.hidden = true
    removeImage = element('button', { className: 'wd-remove', type: 'button', hidden: true }, 'Remove image')
    const note = labeled('Note (optional)', element('textarea', { name: 'note', maxLength: 500 }))
    fields.append(reference, transferred, receiptLabel, drop, picker, receiptPreview, removeImage, note)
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

  if (receiptPreview) {
    receiptPreview.width = 0
    receiptPreview.height = 0
  }

  file = null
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
      async function choose(candidate) {
  if (busy || !candidate || disposed) return

  const current = ++ticket
  file = null
  primary.disabled = true
  error.textContent = ''

  receiptPreview.hidden = true
  receiptPreview.width = 0
  receiptPreview.height = 0
  removeImage.hidden = true

  let bitmap = null

  try {
    const allowedTypes = [
      'image/png',
      'image/jpeg',
      'image/webp',
    ]

    if (!allowedTypes.includes(candidate.type)) {
      throw Error('Use a PNG, JPEG or WebP receipt.')
    }

    const processed = compressImage
      ? await compressImage(candidate)
      : candidate

    if (disposed || ticket !== current) return

    if (
      !(processed instanceof Blob) ||
      !allowedTypes.includes(processed.type) ||
      processed.size === 0
    ) {
      throw Error('Receipt format is invalid.')
    }

    bitmap = await createImageBitmap(processed)

    if (disposed || ticket !== current) return

    if (!bitmap.width || !bitmap.height) {
      throw Error('Receipt image is invalid.')
    }

    const maxDimension = 1600
    const scale = Math.min(
      1,
      maxDimension / Math.max(bitmap.width, bitmap.height)
    )

    receiptPreview.width = Math.max(
      1,
      Math.round(bitmap.width * scale)
    )

    receiptPreview.height = Math.max(
      1,
      Math.round(bitmap.height * scale)
    )

    const context = receiptPreview.getContext('2d')

    if (!context) {
      throw Error('Unable to display receipt preview.')
    }

    context.drawImage(
      bitmap,
      0,
      0,
      receiptPreview.width,
      receiptPreview.height
    )

    file = processed
    receiptPreview.hidden = false
    removeImage.hidden = false

  } catch (e) {
    if (!disposed && ticket === current) {
      file = null
      receiptPreview.hidden = true
      receiptPreview.width = 0
      receiptPreview.height = 0
      removeImage.hidden = true

      error.textContent =
        e?.message || 'Unable to read receipt.'
    }
  } finally {
    if (bitmap) bitmap.close()

    if (!disposed && ticket === current) {
      primary.disabled = false
    }
  }
}
      receiptPreview.hidden = false
      removeImage.hidden = false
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
    drop.onclick = () => { if (!busy) picker.click() }
    drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.click() } }
    drop.ondragover = e => e.preventDefault()
    drop.ondrop = e => { e.preventDefault(); void choose(e.dataTransfer?.files?.[0]) }
    picker.onchange = () => { void choose(picker.files?.[0]); picker.value = '' }
    removeImage.onclick = () => {
  if (busy || disposed) return

  ticket++
  file = null

  receiptPreview.width = 0
  receiptPreview.height = 0
  receiptPreview.hidden = true
  removeImage.hidden = true

  picker.value = ''
  error.textContent = ''
  primary.disabled = false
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

// Admin display metadata only. The recorded reference, receipt binding, amounts,
// settlement state and original accounting notes are immutable in these endpoints.
import { randomUUID } from 'node:crypto'
import { supabase } from '../config/supabase.js'

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const PREFIX = 'SHADOW-INTERNAL-NO-BANK-REF:'
const TABLE = 'admin_withdrawal_payment_details'
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode })
const sources = {
  story: { table: 'author_payouts', reference: 'transfer_reference', statuses: ['scheduled', 'awaiting_receipt', 'paid'] },
  store: { table: 'author_store_withdrawal_requests', reference: 'paid_transaction_id', statuses: ['approved', 'paid'] },
}

export function internalWithdrawalReference(id) {
  const value = String(id || '').toLowerCase()
  if (!UUID.test(value)) throw fail(400, 'Invalid payout ID')
  return `${PREFIX}${value}`
}
export function validateDisplayReference(value) {
  if (typeof value !== 'string') throw fail(400, 'Invalid bank transfer reference')
  const ref = value.trim()
  if (ref && (ref.length < 4 || ref.length > 120 || ref.toUpperCase().startsWith(PREFIX))) {
    throw fail(400, 'Enter a bank transfer reference of 4–120 characters, or leave it blank')
  }
  return ref
}
export function displayWithdrawalReference(id, reference) {
  return reference === internalWithdrawalReference(id) ? '' : String(reference || '')
}
async function readMetadata(db, kind, id) {
  const { data, error } = await db.from(TABLE).select('bank_reference,note,revision').eq('payout_kind', kind).eq('payout_id', id).maybeSingle()
  if (error) throw error
  return data
}
// Only recording uses the fallback. Confirmation and receipt verification must
// continue to use exactly the already-recorded canonical reference.
export async function resolveRecordedWithdrawalReference(kind, id, input, db = supabase) {
  if (!Object.hasOwn(sources, kind)) throw fail(400, 'Invalid payout type')
  const raw = validateDisplayReference(input == null ? '' : input)
  if (raw) return raw
  // Fail closed when the migration has not been deployed; old nonblank flow is unaffected.
  await readMetadata(db, kind, id)
  return internalWithdrawalReference(id)
}
function context(req, res) {
  res.set('Cache-Control', 'private, no-store')
  const owner = String(req.admin?.admin_id || '')
  const grant = req.storyPayoutPageAccess
  if (String(req.admin?.role || '').toLowerCase() !== 'owner' || !owner || grant?.owner !== owner || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= Date.now()) throw fail(403, 'Unlock Withdrawal again')
  const kind = String(req.params.kind || '')
  const id = String(req.params.id || '').toLowerCase()
  if (!Object.hasOwn(sources, kind) || !UUID.test(id)) throw fail(400, 'Invalid payout type or ID')
  return { kind, id, owner, source: sources[kind] }
}
async function readPayout(db, { source, kind, id }) {
  let query = db.from(source.table).select(`id,status,${source.reference},admin_note`).eq('id', id)
  if (kind === 'store') query = query.is('deleted_at', null)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  if (!data || !source.statuses.includes(data.status)) throw fail(404, 'Eligible payout not found')
  return data
}
function originalNote(kind, raw) {
  if (kind === 'store') return typeof raw === 'string' ? raw : ''
  try { const parsed = JSON.parse(raw || '{}'); return typeof parsed?.admin_note === 'string' ? parsed.admin_note : '' } catch { return '' }
}
function details(ctx, payout, metadata) {
  const paid = payout.status === 'paid'
  return {
    ok: true, optional_reference_ready: true, editable: paid,
    ...(paid ? {
      bank_reference: metadata ? metadata.bank_reference : displayWithdrawalReference(ctx.id, payout[ctx.source.reference]),
      note: metadata ? metadata.note : originalNote(ctx.kind, payout.admin_note),
      revision: metadata?.revision || null,
    } : {}),
  }
}
function errorResponse(res, error) {
  if (!error.statusCode) console.error('WITHDRAWAL_PAYMENT_DETAILS', error.code || error.name || 'UNKNOWN')
  return res.status(error.statusCode || 503).json({ ok: false, message: error.statusCode ? error.message : 'Payment details unavailable. Refresh and check before retrying.' })
}
export function createWithdrawalPaymentDetailsHandlers(db = supabase) {
  return {
    async get(req, res) {
      try {
        const ctx = context(req, res)
        const payout = await readPayout(db, ctx)
        const metadata = await readMetadata(db, ctx.kind, ctx.id)
        return res.json(details(ctx, payout, metadata))
      } catch (error) { return errorResponse(res, error) }
    },
    async save(req, res) {
      try {
        const ctx = context(req, res)
        const body = req.body
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 3 || !['bank_reference', 'note', 'expected_revision'].every(k => Object.hasOwn(body, k))) throw fail(400, 'Only bank reference and note may be edited')
        const reference = validateDisplayReference(body.bank_reference)
        if (typeof body.note !== 'string' || body.note.length > 500 || !(body.expected_revision === null || (typeof body.expected_revision === 'string' && UUID.test(body.expected_revision)))) throw fail(400, 'Invalid note or revision')
        const payout = await readPayout(db, ctx)
        if (payout.status !== 'paid') throw fail(409, 'Only paid payment details may be edited')
        const current = await readMetadata(db, ctx.kind, ctx.id)
        if ((current?.revision || null) !== body.expected_revision) throw fail(409, 'Payment details changed. Reopen and refresh before editing.')
        const payload = { bank_reference: reference, note: body.note.trim(), revision: randomUUID(), updated_by: ctx.owner, updated_at: new Date().toISOString() }
        const write = current
          ? db.from(TABLE).update(payload).eq('payout_kind', ctx.kind).eq('payout_id', ctx.id).eq('revision', current.revision)
          : db.from(TABLE).insert({ ...payload, payout_kind: ctx.kind, payout_id: ctx.id })
        const { data, error } = await write.select('bank_reference,note,revision').maybeSingle()
        if (error?.code === '23505' || (!error && !data)) throw fail(409, 'Payment details changed. Reopen and refresh before editing.')
        if (error) throw error
        return res.json(details(ctx, payout, data))
      } catch (error) { return errorResponse(res, error) }
    },
  }
}
const handlers = createWithdrawalPaymentDetailsHandlers()
export const getAdminWithdrawalPaymentDetails = handlers.get
export const saveAdminWithdrawalPaymentDetails = handlers.save

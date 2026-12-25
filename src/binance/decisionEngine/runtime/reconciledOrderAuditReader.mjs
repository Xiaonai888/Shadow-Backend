import { createPositionOrderVerifier } from '../../positionOrderVerifier.mjs';
import { normalizeReconciledAuditScope, normalizeReconciledReservation } from './reconciledReservationScope.mjs';
import { prepareReconciledOrderAudit, auditReconciledOrder } from './reconciledOrderAudit.mjs';

const deny=status=>Object.freeze({status,accepted:false,executionAllowed:false,releaseClaim:false});

/**
 * Explicit, backend-only historical audit for the existing Spot Demo ledger.
 * Caller MUST authenticate and authorize the account before calling.
 * Maximum two scoped single-row reads + one existing read-only verifier RPC.
 * No scheduler, retry, release, account switch, order submission or writes.
 */
export function createReconciledOrderAuditReader(client) {
  if (typeof client?.schema !== 'function') throw Error('INVALID_AUDIT_CLIENT');
  const verify = createPositionOrderVerifier(client);
  let busy = false;
  return Object.freeze({
    async read(input) {
      let scope;
      try { scope=normalizeReconciledAuditScope(input); }
      catch { return deny('INVALID_SCOPE'); }
      if (busy) return deny('BUSY');
      busy=true;
      try {
        const {data:reservation,error:rError}=await client.schema('public')
          .from('binance_bot_order_reservations')
          // Cast numeric to text at the DB boundary to avoid JS rounding.
          .select('id,account_id,symbol,side,quantity::text,state')
          .eq('id',scope.reservationId).eq('account_id',scope.accountId)
          .eq('symbol',scope.symbol).eq('side',scope.side).limit(1).maybeSingle();
        if (rError) return deny('AUDIT_READ_UNAVAILABLE');
        if (!reservation) return deny('RESERVATION_NOT_FOUND');
        let normalized;
        try { normalized=normalizeReconciledReservation({scope,reservation}); }
        catch (error) {
          return deny(error?.message==='RESERVATION_NOT_RECONCILED'
            ? 'RESERVATION_NOT_RECONCILED' : 'RESERVATION_EVIDENCE_INVALID');
        }
        const {data:fillRow,error:fError}=await client.schema('public')
          .from('binance_bot_fill_summaries').select('reservation_id,account_id,summary')
          .eq('reservation_id',scope.reservationId).eq('account_id',scope.accountId)
          .limit(1).maybeSingle();
        if (fError) return deny('AUDIT_READ_UNAVAILABLE');
        if (!fillRow) return deny('FILL_SUMMARY_NOT_FOUND');

        // Copy the DB response once; no external object mutations during RPC.
        const snapshot=structuredClone(fillRow);
        const prepared=prepareReconciledOrderAudit({scope,reservation:normalized,fillRow:snapshot});
        if (prepared.status!=='AUDIT_INPUT_READY') return prepared;
        const verification=await verify({accountId:scope.accountId,reservationId:scope.reservationId});
        return auditReconciledOrder({scope,reservation:normalized,fillRow:snapshot,verification});
      } catch { return deny('AUDIT_READ_UNAVAILABLE'); }
      finally { busy=false; }
    },
  });
}

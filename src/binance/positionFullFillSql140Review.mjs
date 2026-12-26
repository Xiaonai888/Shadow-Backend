// Read-only evaluation of the single result row from SQL 140.
// This does not execute SQL or attest that operator-supplied evidence is authentic.
const FIELDS = Object.freeze([
  'installed', 'anon_execute', 'authenticated_execute', 'service_execute',
  'partial_accepted', 'historical_partial_releases',
  'full_fill_reservation_mismatches', 'audit_passed'
]);
const ZERO_FIELDS = Object.freeze([
  'partial_accepted', 'historical_partial_releases', 'full_fill_reservation_mismatches'
]);
const result = (status, failedChecks = []) => Object.freeze({
  status,
  passed: status === 'SQL_140_EVIDENCE_REVIEWED',
  failedChecks: Object.freeze([...failedChecks]),
  // SQL output must be authenticated independently by the operator.
  independentlyVerified: false,
  executionAllowed: false,
  safeToRelease: false
});
const isZero = value => value === 0 || value === '0';

/** Accept ONLY an unmodified single-row SQL 140 result, never an arbitrary truthy flag. */
export function reviewPositionFullFillSql140(rows) {
  if (!Array.isArray(rows) || rows.length !== 1 ||
      !rows[0] || typeof rows[0] !== 'object' || Array.isArray(rows[0])) {
    return result('SQL_140_EVIDENCE_MISSING_OR_INVALID');
  }
  const row = rows[0];
  if (FIELDS.some(field => !Object.hasOwn(row, field))) {
    return result('SQL_140_EVIDENCE_MISSING_OR_INVALID');
  }
  const failed = [];
  if (row.installed !== true) failed.push('MIGRATION_NOT_VERIFIED');
  if (row.anon_execute !== false || row.authenticated_execute !== false ||
      row.service_execute !== true) failed.push('RPC_PERMISSIONS_NOT_VERIFIED');
  for (const field of ZERO_FIELDS) {
    if (!isZero(row[field])) failed.push(field.toUpperCase());
  }
  if (row.audit_passed !== true) failed.push('AUDIT_NOT_PASSED');
  return failed.length ? result('SQL_140_RECONCILIATION_REQUIRED', failed)
    : result('SQL_140_EVIDENCE_REVIEWED');
}

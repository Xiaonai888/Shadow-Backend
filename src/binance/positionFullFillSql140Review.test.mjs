import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewPositionFullFillSql140} from './positionFullFillSql140Review.mjs';

const clean = Object.freeze({
  installed: true, anon_execute: false, authenticated_execute: false,
  service_execute: true, partial_accepted: 0, historical_partial_releases: 0,
  full_fill_reservation_mismatches: 0, audit_passed: true
});

test('clean SQL 140 evidence is observational only', () => {
  const r = reviewPositionFullFillSql140([clean]);
  assert.equal(r.status, 'SQL_140_EVIDENCE_REVIEWED');
  assert.equal(r.passed, true);
  assert.equal(r.independentlyVerified, false);
  assert.equal(r.executionAllowed, false);
  assert.equal(r.safeToRelease, false);
  assert.ok(Object.isFrozen(r));
});

test('accepts bigint zero text, not unsafe coercions', () => {
  const r = reviewPositionFullFillSql140([{...clean,
    partial_accepted: '0', historical_partial_releases: '0',
    full_fill_reservation_mismatches: '0'}]);
  assert.equal(r.passed, true);
  for (const bad of [null, false, '', '00', 0.1, -1, '0.0']) {
    assert.equal(reviewPositionFullFillSql140([{...clean,
      partial_accepted: bad}]).passed, false);
  }
});

test('rejects no row, duplicate rows, missing columns and forged success flag', () => {
  for (const rows of [null, [], [clean, clean], [null], [{}],
    [{...clean, service_execute: undefined}],
    [{installed:true,audit_passed:true}]]) {
    assert.equal(reviewPositionFullFillSql140(rows).passed, false);
  }
});

test('denies inappropriate grants and missing migration', () => {
  for (const patch of [{installed:false}, {anon_execute:true},
    {authenticated_execute:true}, {service_execute:false}, {audit_passed:false}]) {
    const r = reviewPositionFullFillSql140([{...clean,...patch}]);
    assert.equal(r.status, 'SQL_140_RECONCILIATION_REQUIRED');
    assert.ok(r.failedChecks.length > 0);
  }
});

test('historical partials, accepted partials and mismatches fail closed', () => {
  for (const field of ['partial_accepted', 'historical_partial_releases',
    'full_fill_reservation_mismatches']) {
    const r = reviewPositionFullFillSql140([{...clean,[field]:1}]);
    assert.equal(r.passed, false);
    assert.ok(r.failedChecks.includes(field.toUpperCase()));
  }
});

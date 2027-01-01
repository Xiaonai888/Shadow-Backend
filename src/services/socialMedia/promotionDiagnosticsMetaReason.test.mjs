import test from 'node:test';
import assert from 'node:assert/strict';
import {
  metaDiagnosticReason
} from './promotionDiagnosticsMetaReason.service.js';

test('captures provider error and subcode without secrets', () => {
  assert.equal(
    metaDiagnosticReason('SOCIAL_META_REQUEST_FAILED', {
      status: 401,
      metaCode: 190,
      metaSubcode: 463,
      message: 'secret'
    }),
    'SOCIAL_META_REQUEST_FAILED:HTTP_401:META_190:SUB_463'
  );
});

test('handles missing subcode', () => {
  assert.equal(
    metaDiagnosticReason('SOCIAL_META_REQUEST_FAILED', {
      status: 400,
      metaCode: 190
    }),
    'SOCIAL_META_REQUEST_FAILED:HTTP_400:META_190:SUB_UNKNOWN'
  );
});

test('rejects unsafe provider values', () => {
  assert.equal(
    metaDiagnosticReason('SOCIAL_META_REQUEST_FAILED', {
      status: 'token',
      metaCode: -1,
      metaSubcode: 'secret'
    }),
    'SOCIAL_META_REQUEST_FAILED:HTTP_UNKNOWN:META_UNKNOWN:SUB_UNKNOWN'
  );
});

test('preserves unrelated errors', () => {
  assert.equal(
    metaDiagnosticReason('OTHER', {}),
    'OTHER'
  );
});

import { expect, test } from 'vitest';
import { encodeProbe, decodeProbe, cloudErrorCode, SessionFence, PROBE_ID } from '../src/cloud/protocol';

const value = { title: '网页 → 原生 🎵', body: '中文\n2026-11-28', isDeleted: false };
test('CloudKit BYTES preserves Unicode and Swift Codable field names', () => {
  const record = encodeProbe(value, 'revision-test');
  expect(record.recordName).toBe(PROBE_ID);
  expect(record.fields.payload.type).toBe('BYTES');
  expect(JSON.parse(Buffer.from(record.fields.payload.value, 'base64').toString())).toEqual(value);
  expect(decodeProbe({ ...record, recordChangeTag: 'server-tag' }).value).toEqual(value);
});
test('updates carry the server change tag and preserved deletion marker', () => {
  const restored = { ...value, deletionID: 'C28B7DE3-D4E3-4623-87FA-252315980222' };
  const record = encodeProbe(restored, 'new-revision', 'baseline-tag');
  expect(record.recordChangeTag).toBe('baseline-tag');
  expect(decodeProbe(record).value.deletionID).toBe(restored.deletionID);
});
test('rejects records outside the dedicated test identity or with malformed data', () => {
  const record = encodeProbe(value, 'r');
  expect(() => decodeProbe({ ...record, recordName: 'unrelated-user-record' })).toThrow();
  expect(() => decodeProbe({ ...record, fields: { payload: { value: btoa('{"title":false}') } } })).toThrow();
});
test('rejects future payload fields so older client cannot erase them', () => {
  const record = encodeProbe(value, 'r');
  record.fields.payload.value = Buffer.from(JSON.stringify({ ...value, futureField: 'keep me' })).toString('base64');
  expect(() => decodeProbe(record)).toThrow(/Unsupported/);
});
test('cloud diagnostics expose codes only, never server reasons or token URLs', () => {
  expect(cloudErrorCode({ serverErrorCode: 'AUTHENTICATION_FAILED', reason: 'secret-value' })).toBe('AUTHENTICATION_FAILED');
  expect(cloudErrorCode({ message: 'https://example.com?token=secret' })).toBe('REQUEST_FAILED');
});
test('a prior account operation cannot publish its late result', () => {
  const fence = new SessionFence(); const old = fence.capture();
  fence.invalidate();
  expect(() => fence.assert(old)).toThrow(/ACCOUNT_CHANGED/);
  expect(() => fence.assert(fence.capture())).not.toThrow();
});

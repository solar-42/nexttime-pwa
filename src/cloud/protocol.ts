export const PROBE_ID = 'F532B2D9-91C6-4D7D-A95E-2D4D7F3C2026';
export const PROBE_ZONE = 'NextTimeTextProbe';
export interface ProbeValue { title: string; body: string; isDeleted: boolean; deletionID?: string }
export interface ProbeRecord {
  recordName: string; recordType: string; recordChangeTag?: string;
  fields: { payload: { value: string; type: string }; revision: { value: string; type: string } };
}
function validateValue(value: unknown): asserts value is ProbeValue {
  if (!value || typeof value !== 'object') throw Error('INVALID_PAYLOAD');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(key => !['title','body','isDeleted','deletionID'].includes(key))) throw Error('Unsupported payload fields');
  if (typeof v.title !== 'string' || typeof v.body !== 'string' || typeof v.isDeleted !== 'boolean' ||
      v.title.length > 500 || v.body.length > 10000 ||
      (v.deletionID !== undefined && (typeof v.deletionID !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v.deletionID)))) throw Error('INVALID_PAYLOAD');
  if (v.isDeleted && !v.deletionID) throw Error('INVALID_DELETION');
}
export function encodeProbe(value: ProbeValue, revision: string, tag?: string): ProbeRecord {
  validateValue(value);
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const payload = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  return { recordName: PROBE_ID, recordType: 'ProbeText', ...(tag ? { recordChangeTag: tag } : {}),
    fields: { payload: { value: payload, type: 'BYTES' }, revision: { value: revision, type: 'STRING' } } };
}
export function decodeProbe(record: unknown): { value: ProbeValue; tag?: string; revision?: string } {
  const r = record as ProbeRecord;
  if (!r || r.recordName !== PROBE_ID || r.recordType !== 'ProbeText' || typeof r.fields?.payload?.value !== 'string' || r.fields.payload.value.length > 100000) throw Error('INVALID_RECORD');
  const bytes = Uint8Array.from(atob(r.fields.payload.value), char => char.charCodeAt(0));
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  validateValue(value);
  return { value, tag: r.recordChangeTag, revision: r.fields.revision?.value };
}
export function cloudErrorCode(error: unknown): string {
  const e = error as { serverErrorCode?: string; message?: string };
  const candidate = e?.serverErrorCode ?? e?.message;
  return typeof candidate === 'string' && /^[A-Z][A-Z_]{2,60}$/.test(candidate) ? candidate : 'REQUEST_FAILED';
}
export class SessionFence {
  private epoch = 0;
  capture() { return this.epoch; }
  invalidate() { this.epoch++; }
  assert(epoch: number) { if (epoch !== this.epoch) throw Error('ACCOUNT_CHANGED'); }
}

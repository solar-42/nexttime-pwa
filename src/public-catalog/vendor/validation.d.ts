import type { PublicRecord } from '../types';
export function hash(value: string | Uint8Array): string;
export function jcs(value: unknown): string;
export function recordHash(value: PublicRecord): string;
export function stateHash(records: PublicRecord[]): string;
export function sorted(records: PublicRecord[]): PublicRecord[];
export function validateSchema(value: unknown, protocol?: boolean): void;
export function validateRecords(records: PublicRecord[], options?: {previousRecords?:PublicRecord[];allowLaterNewRevision?:boolean}): PublicRecord[];

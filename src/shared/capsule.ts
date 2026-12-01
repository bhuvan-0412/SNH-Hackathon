import type { Op, State } from './ops.ts';
import { isValidOp } from './validate.ts';

/**
 * Work in transit between two of one person's devices, without a network.
 * `ops` keep their ids, so whichever device reaches the server first, each happens once.
 * `fields` is what the sender last knew, so a device that is further behind can still show it.
 */
export interface Capsule {
  id: string;
  user: string;
  deviceId: string;
  label: string;
  at: number;
  ops: Op[];
  cursor: number;
  fields: State;
}

const MAGIC = new TextEncoder().encode('WPC1');
const ROUNDS = 600_000;
const MAX_BYTES = 2_000_000;
// No 0/O, 1/I/L or U, so a code read off one screen can be typed on another.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

export class CarryError extends Error {}

/** About 49 bits, stretched by PBKDF2: short enough to type, too long to guess from a lost file. */
export function newCode(): string {
  let code = '';
  while (code.length < 10) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte! < 240) code += ALPHABET[byte! % 30];
  }
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}
const normal = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function keyFrom(code: string, salt: BufferSource): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(normal(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, raw,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(through as ReadableWritablePair<Uint8Array, Uint8Array<ArrayBuffer>>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { await reader.cancel(); throw new CarryError('This file is too large to be carried work.'); }
    parts.push(value);
  }
  return join(...parts);
}
function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function seal(capsule: Capsule, code: string): Promise<Uint8Array<ArrayBuffer>> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = await pipe(new TextEncoder().encode(JSON.stringify(capsule)), new CompressionStream('deflate-raw'));
  const head = join(MAGIC, salt, iv);
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, await keyFrom(code, salt), plain);
  return join(head, new Uint8Array(body));
}

export async function unseal(sealed: Uint8Array<ArrayBuffer>, code: string): Promise<Capsule> {
  if (sealed.length < 48 || sealed.length > MAX_BYTES || MAGIC.some((b, i) => sealed[i] !== b)) {
    throw new CarryError('This is not carried Waypoint work.');
  }
  const head = sealed.slice(0, 32);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: head.slice(20, 32), additionalData: head },
      await keyFrom(code, head.slice(4, 20)), sealed.slice(32));
  } catch {
    throw new CarryError('That code does not open this. Check the code, or make a new one on the other device.');
  }
  const value: unknown = JSON.parse(new TextDecoder().decode(await pipe(new Uint8Array(plain), new DecompressionStream('deflate-raw'))));
  if (!isCapsule(value)) throw new CarryError('This was made by a version of Waypoint that this device cannot read.');
  return value;
}

function isCapsule(v: unknown): v is Capsule {
  const c = v as Capsule;
  const authored = (o: Op) => isValidOp(o) && typeof o.user === 'string' && typeof o.device === 'string';
  return !!c && typeof c === 'object'
    && [c.id, c.user, c.deviceId, c.label].every((s) => typeof s === 'string' && s.length > 0 && s.length <= 64)
    && Number.isSafeInteger(c.at) && Number.isSafeInteger(c.cursor)
    && Array.isArray(c.ops) && c.ops.every((o) => authored(o) && o.user === c.user)
    && !!c.fields && typeof c.fields === 'object'
    && Object.entries(c.fields).every(([key, f]) => !!f && Array.isArray(f.rivals)
      && [f.current, ...f.rivals].every((o) => authored(o) && o.key === key));
}

export const toText = (bytes: Uint8Array): string =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function fromText(text: string): Uint8Array<ArrayBuffer> {
  try {
    return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    throw new CarryError('This link is incomplete. Scan it again, or use the file.');
  }
}

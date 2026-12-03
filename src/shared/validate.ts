import { CHECKS, TRUCKS, type Manifest } from './dispatch.ts';
import { ITEMS, STAGES } from './domain.ts';
import type { Op } from './ops.ts';

const ALLOC = /^alloc\/s[1-5]\/(water|food|medical)$/;
const NOTE = /^note\/s[1-5]$/;
const STOCK = /^stock\/(water|food|medical)$/;

const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{8,64}$/.test(v);
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Whether a message from outside is a well-formed op with a value its field can hold. */
export function isValidOp(v: unknown): v is Op {
  if (!isObject(v) || !isId(v.id) || typeof v.key !== 'string') return false;
  if (v.saw !== null && !isId(v.saw)) return false;
  if (v.settles !== undefined && !(Array.isArray(v.settles) && v.settles.length <= 50 && v.settles.every(isId))) return false;
  if (!Number.isSafeInteger(v.at) || (v.at as number) < 0) return false;
  return isValidValue(v.key, v.value);
}

function isValidValue(key: string, value: unknown): boolean {
  if (ALLOC.test(key) || STOCK.test(key)) return isCount(value);
  if (NOTE.test(key)) return isText(value, 2000);
  if (/^route\/s[1-5]$/.test(key)) return value === '' || TRUCKS.includes(value as never);
  if (/^sent\/t[1-5]$/.test(key)) return isManifest(value);
  const check = /^draft\/check\/t[1-5]\/(\w+)$/.exec(key);
  if (check) return Object.hasOwn(CHECKS, check[1]!) && (value === null || isText(value, 300));
  if (key === 'place/here') return isPlace(value);
  if (/^handover\/[\w-]{8,64}$/.test(key)) return isHandover(value);
  if (/^took\/[\w-]{8,64}$/.test(key)) return value === true;
  if (key.startsWith('draft/')) {
    const target = key.slice('draft/'.length);
    if (!ALLOC.test(target) && !NOTE.test(target)) return false;
    return value === null
      || (isObject(value) && isText(value.text, 2000) && (value.base === null || isId(value.base)));
  }
  return false;
}

/** Someone's place and unsaved work, given to a teammate. Each draft must be one we would accept on its own. */
function isHandover(v: unknown): boolean {
  if (!isObject(v) || !isText(v.to, 40) || !isText(v.note, 500) || !isPlace(v.place) || !isObject(v.drafts)) return false;
  const drafts = Object.entries(v.drafts);
  return drafts.length <= 40 && drafts.every(([k, d]) => k.startsWith('draft/') && d !== null && isValidValue(k, d));
}

function isManifest(v: unknown): v is Manifest {
  return Array.isArray(v) && v.length > 0 && v.length <= 5 && v.every((m) => isObject(m)
    && Object.keys(m).length === 4 && /^s[1-5]$/.test(String(m.shelter)) && ITEMS.every((i) => isCount(m[i])));
}

function isPlace(v: unknown): boolean {
  if (!isObject(v)) return false;
  const w = v.whatIf;
  return STAGES.includes(v.stage as never)
    && (v.shelter === null || isText(v.shelter, 10))
    && (v.device === undefined || isText(v.device, 64))
    && (v.focus === null || isText(v.focus, 60))
    && (v.layout === 'side' || v.layout === 'sheet')
    && (w === null || (isObject(w) && ITEMS.includes(w.item as never) && Number.isInteger(w.percent)
      && (w.percent as number) >= 0 && (w.percent as number) <= 200 && Number.isInteger(w.left)));
}

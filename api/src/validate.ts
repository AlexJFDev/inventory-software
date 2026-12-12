import { badRequest } from './errors.ts';

export type Obj = Record<string, unknown>;

export function asObject(v: unknown): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw badRequest('body must be a JSON object');
  return v as Obj;
}

export function text(o: Obj, key: string, opts: { required?: boolean; max?: number } = {}): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (opts.required) throw badRequest(`${key} is required`);
    return undefined;
  }
  if (typeof v !== 'string') throw badRequest(`${key} must be a string`);
  const s = v.trim();
  if (opts.required && !s) throw badRequest(`${key} must not be empty`);
  if (s.length > (opts.max ?? 2000)) throw badRequest(`${key} is too long`);
  return s;
}

export function int(o: Obj, key: string, opts: { required?: boolean; min?: number; max?: number } = {}): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) {
    if (opts.required) throw badRequest(`${key} is required`);
    return undefined;
  }
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw badRequest(`${key} must be an integer`);
  if (v < (opts.min ?? 0)) throw badRequest(`${key} must be >= ${opts.min ?? 0}`);
  if (v > (opts.max ?? 1_000_000_000)) throw badRequest(`${key} is too large`);
  return v;
}

export function date(o: Obj, key: string, opts: { required?: boolean } = {}): string | undefined {
  const s = text(o, key, { required: opts.required, max: 10 });
  if (s === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw badRequest(`${key} must be YYYY-MM-DD`);
  return s;
}

export function oneOf<T extends string>(o: Obj, key: string, allowed: readonly T[]): T | undefined {
  const s = text(o, key);
  if (s === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(s)) throw badRequest(`${key} must be one of ${allowed.join(', ')}`);
  return s as T;
}

export function float(o: Obj, key: string, opts: { min?: number; max?: number } = {}): number | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw badRequest(`${key} must be a number`);
  if (v < (opts.min ?? 0) || v > (opts.max ?? 1e9)) throw badRequest(`${key} is out of range`);
  return v;
}

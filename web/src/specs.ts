import type { FieldDef, ItemType, Specs } from './api/client';

/** Form state for specs is all strings ('yes'/'no'/'' for booleans) so inputs bind simply. */
export type SpecForm = Record<string, string>;

export function toForm(type: ItemType | undefined, specs: Specs | undefined): SpecForm {
  const out: SpecForm = {};
  for (const f of type?.fields ?? []) {
    const v = specs?.[f.key];
    out[f.key] = v === undefined ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
  }
  return out;
}

function convert(f: FieldDef, raw: string): string | number | boolean | undefined {
  const v = raw.trim();
  if (v === '') return undefined;
  if (f.type === 'number') {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${f.label} must be a non-negative number`);
    return n;
  }
  if (f.type === 'boolean') return v === 'yes';
  return v;
}

export function fromForm(type: ItemType | undefined, form: SpecForm): Specs {
  const out: Specs = {};
  for (const f of type?.fields ?? []) {
    const v = convert(f, form[f.key] ?? '');
    if (v !== undefined) out[f.key] = v;
  }
  return out;
}

import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { badRequest, notFound } from '../errors.ts';
import { KINDS, typeDef, validateSpecs, type Specs, type SpecValue } from '../itemTypes.ts';
import { outlierBounds, summarize, type Stats } from '../stats.ts';
import { matchesText, parseTextQuery, searchWords, words } from '../textMatch.ts';
import { asObject, date, int, oneOf, text, type Obj } from '../validate.ts';

export const PRICE_TYPES = ['sold', 'asking'] as const;
export type PriceType = (typeof PRICE_TYPES)[number];

export interface Comp {
  id: number;
  kind: string;
  manufacturer: string;
  model: string;
  description: string;
  specs: Specs;
  condition: string;
  price_cents: number;
  quantity: number;
  price_type: PriceType;
  source: string;
  url: string;
  retrieved_date: string;
  notes: string;
  created_at: string;
  unit_price_cents: number; // price / quantity, what all the statistics use
}

const unitPrice = (price: number, qty: number) => Math.round(price / qty);
const today = () => new Date().toISOString().slice(0, 10);

function hydrate(row: unknown): Comp {
  const r = row as Omit<Comp, 'specs' | 'unit_price_cents'> & { specs: string };
  let specs: Specs = {};
  try { specs = JSON.parse(r.specs || '{}'); } catch { /* corrupt: treat as empty */ }
  return { ...r, specs, unit_price_cents: unitPrice(r.price_cents, r.quantity) };
}

export function getComp(db: DB, id: number): Comp {
  const row = db.prepare('SELECT * FROM comps WHERE id = ?').get(id);
  if (!row) throw notFound('comp', id);
  return hydrate(row);
}

interface Row {
  kind: string; manufacturer: string; model: string; description: string; specs: string; condition: string;
  price: number; quantity: number; price_type: PriceType; source: string; url: string; date: string; notes: string;
}

function parseComp(o: Obj, cur?: Comp): Row {
  const kind = oneOf(o, 'kind', KINDS) ?? cur?.kind ?? 'other';
  const manufacturer = text(o, 'manufacturer', { max: 100 }) ?? cur?.manufacturer ?? '';
  const model = text(o, 'model', { max: 200 }) ?? cur?.model ?? '';
  const description = text(o, 'description', { max: 300 }) ?? cur?.description ?? '';
  if (!manufacturer && !model && !description) throw badRequest('give a description, manufacturer or model');
  const specs = 'specs' in o ? validateSpecs(kind, o.specs) : kind === cur?.kind ? cur.specs : {};
  const price = int(o, 'price_cents', { required: !cur }) ?? cur!.price_cents;
  return {
    kind, manufacturer, model, description, specs: JSON.stringify(specs),
    condition: text(o, 'condition', { max: 200 }) ?? cur?.condition ?? '',
    price, quantity: int(o, 'quantity', { min: 1, max: 10_000 }) ?? cur?.quantity ?? 1,
    price_type: oneOf(o, 'price_type', PRICE_TYPES) ?? cur?.price_type ?? 'sold',
    source: text(o, 'source', { max: 100 }) ?? cur?.source ?? '',
    url: text(o, 'url', { max: 1000 }) ?? cur?.url ?? '',
    date: date(o, 'retrieved_date') ?? cur?.retrieved_date ?? today(),
    notes: text(o, 'notes') ?? cur?.notes ?? '',
  } as Row;
}

function insert(db: DB, r: Row): number {
  const res = db.prepare(
    `INSERT INTO comps (kind, manufacturer, model, description, specs, condition, price_cents, quantity, price_type, source, url, retrieved_date, notes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(r.kind, r.manufacturer, r.model, r.description, r.specs, r.condition, r.price, r.quantity, r.price_type, r.source, r.url, r.date, r.notes);
  return Number(res.lastInsertRowid);
}

export const createComp = (db: DB, body: unknown): Comp => tx(db, () => getComp(db, insert(db, parseComp(asObject(body)))));

/** All-or-nothing bulk add: body { comps: [...] } (max 500). */
export function createComps(db: DB, body: unknown): Comp[] {
  const o = asObject(body);
  if (!Array.isArray(o.comps) || o.comps.length === 0 || o.comps.length > 500) throw badRequest('comps must be an array of 1 to 500');
  return tx(db, () => o.comps.map((c: unknown) => getComp(db, insert(db, parseComp(asObject(c))))));
}

export function updateComp(db: DB, id: number, body: unknown): Comp {
  return tx(db, () => {
    const cur = getComp(db, id);
    const r = parseComp(asObject(body), cur);
    db.prepare(
      `UPDATE comps SET kind=?, manufacturer=?, model=?, description=?, specs=?, condition=?, price_cents=?, quantity=?,
         price_type=?, source=?, url=?, retrieved_date=?, notes=? WHERE id=?`,
    ).run(r.kind, r.manufacturer, r.model, r.description, r.specs, r.condition, r.price, r.quantity, r.price_type, r.source, r.url, r.date, r.notes, id);
    return getComp(db, id);
  });
}

export function deleteComp(db: DB, id: number): void {
  getComp(db, id);
  db.prepare('DELETE FROM comps WHERE id = ?').run(id);
}

// ------------------------------------------------------------------ price check ----

type SpecFilter = SpecValue | { min?: number; max?: number };

export interface CompQuery {
  kind?: string;
  q?: string;
  manufacturer?: string;
  model?: string;
  specs: Record<string, SpecFilter>;
  condition?: string;
  price_type?: PriceType;
  source?: string;
  since?: string;
  ignore_outliers: boolean;
  exclude_ids: number[];
}

function parseQuery(raw: unknown, now: string): CompQuery {
  const o = asObject(raw ?? {});
  const kind = oneOf(o, 'kind', KINDS);
  const days = int(o, 'days', { min: 1, max: 36_500 });
  let since = date(o, 'since');
  if (days !== undefined && !since) since = new Date(Date.parse(now) - days * 86_400_000).toISOString().slice(0, 10);
  const specs: Record<string, SpecFilter> = {};
  if (o.specs !== undefined && o.specs !== null) {
    if (typeof o.specs !== 'object' || Array.isArray(o.specs)) throw badRequest('specs must be an object');
    if (!kind) throw badRequest('choose a kind to filter by specs');
    const def = typeDef(kind)!;
    for (const [key, v] of Object.entries(o.specs as Record<string, unknown>)) {
      const f = def.fields.find((x) => x.key === key);
      if (!f) throw badRequest(`"${key}" is not a field of type ${kind}`);
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'object' && !Array.isArray(v)) {
        if (f.type !== 'number') throw badRequest(`${key}: ranges only apply to number fields`);
        const { min, max } = v as { min?: unknown; max?: unknown };
        for (const b of [min, max]) if (b !== undefined && (typeof b !== 'number' || !Number.isFinite(b))) throw badRequest(`${key}: min/max must be numbers`);
        specs[key] = { min: min as number | undefined, max: max as number | undefined };
      } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        specs[key] = v;
      } else throw badRequest(`${key}: invalid filter`);
    }
  }
  const exclude = o.exclude_ids ?? [];
  if (!Array.isArray(exclude) || exclude.some((x) => !Number.isInteger(x))) throw badRequest('exclude_ids must be an array of integers');
  if (o.ignore_outliers !== undefined && typeof o.ignore_outliers !== 'boolean') throw badRequest('ignore_outliers must be true or false');
  return {
    kind, q: text(o, 'q', { max: 300 }), manufacturer: text(o, 'manufacturer', { max: 100 }), model: text(o, 'model', { max: 200 }),
    specs, condition: text(o, 'condition', { max: 200 }), price_type: oneOf(o, 'price_type', PRICE_TYPES),
    source: text(o, 'source', { max: 100 }), since, ignore_outliers: o.ignore_outliers === true, exclude_ids: exclude as number[],
  };
}

const norm = (s: string) => words(s).join(' ');

function specMatches(have: SpecValue | undefined, want: SpecFilter): boolean {
  if (have === undefined) return false;
  if (typeof want === 'object') {
    if (typeof have !== 'number') return false;
    return (want.min === undefined || have >= want.min) && (want.max === undefined || have <= want.max);
  }
  if (typeof want === 'string' && typeof have === 'string') return norm(have).includes(norm(want)) && norm(want) !== '';
  return have === want;
}

export interface CompHit extends Comp {
  age_days: number;
  outlier: boolean;
  excluded: boolean; // removed by exclude_ids
  included: boolean; // counted in the statistics
  vs_mean_pct: number | null;
}
export interface FacetValue { value: string; count: number; mean_cents: number }
export interface PriceCheck {
  query: CompQuery;
  matched: number; // comps that matched the filters
  included: number; // comps used for the statistics
  stats: Stats | null;
  by_price_type: Partial<Record<PriceType, Stats>>;
  trend: { last_30d: Stats | null; before: Stats | null; change_pct: number | null };
  newest_date: string | null;
  oldest_date: string | null;
  comps: CompHit[];
  truncated: boolean;
  facets: Record<string, FacetValue[]>;
}

const MAX_LIST = 500;

/**
 * Price check. Filters are all optional and combine with AND, so you can go broad ("RTX 4060 Ti") or
 * narrow (+ vram 8, + manufacturer Gigabyte, + last 30 days). Statistics use per-unit prices.
 */
export function priceCheck(db: DB, raw: unknown, now: string = today()): PriceCheck {
  const q = parseQuery(raw, now);
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.kind) { where.push('kind = ?'); args.push(q.kind); }
  if (q.price_type) { where.push('price_type = ?'); args.push(q.price_type); }
  if (q.since) { where.push('retrieved_date >= ?'); args.push(q.since); }
  if (q.source) { where.push('source = ? COLLATE NOCASE'); args.push(q.source); }
  if (q.condition) { where.push('condition = ? COLLATE NOCASE'); args.push(q.condition); }
  const rows = db.prepare(`SELECT * FROM comps ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY retrieved_date DESC, id DESC`)
    .all(...args).map(hydrate);

  const textQ = q.q ? parseTextQuery(q.q) : null;
  const modelQ = q.model ? parseTextQuery(q.model) : null;
  const mfr = q.manufacturer ? norm(q.manufacturer) : null;
  const matched = rows.filter((c) => {
    if (mfr !== null && norm(c.manufacturer) !== mfr) return false;
    if (textQ && !matchesText(searchWords(c), textQ)) return false;
    if (modelQ && !matchesText(new Set(words(`${c.model} ${c.description}`)), modelQ)) return false;
    return Object.entries(q.specs).every(([k, want]) => specMatches(c.specs[k], want));
  });

  const excluded = new Set(q.exclude_ids);
  const pool = matched.filter((c) => !excluded.has(c.id));
  const bounds = outlierBounds(pool.map((c) => c.unit_price_cents));
  const isOutlier = (c: Comp) => bounds !== null && (c.unit_price_cents < bounds.low || c.unit_price_cents > bounds.high);
  const used = pool.filter((c) => !(q.ignore_outliers && isOutlier(c)));
  const stats = summarize(used.map((c) => c.unit_price_cents));

  const nowMs = Date.parse(now);
  const age = (c: Comp) => Math.max(0, Math.floor((nowMs - Date.parse(c.retrieved_date)) / 86_400_000));
  const usedIds = new Set(used.map((c) => c.id));
  const hits: CompHit[] = matched.map((c) => ({
    ...c, age_days: age(c), outlier: !excluded.has(c.id) && isOutlier(c), excluded: excluded.has(c.id),
    included: usedIds.has(c.id),
    vs_mean_pct: stats && usedIds.has(c.id) ? Math.round(((c.unit_price_cents - stats.mean_cents) / stats.mean_cents) * 1000) / 10 : null,
  }));

  const byType: PriceCheck['by_price_type'] = {};
  for (const t of PRICE_TYPES) {
    const s = summarize(used.filter((c) => c.price_type === t).map((c) => c.unit_price_cents));
    if (s) byType[t] = s;
  }
  const recent = used.filter((c) => age(c) <= 30).map((c) => c.unit_price_cents);
  const before = used.filter((c) => age(c) > 30).map((c) => c.unit_price_cents);
  const r = summarize(recent);
  const b = summarize(before);
  const trend = { last_30d: r, before: b, change_pct: r && b ? Math.round(((r.mean_cents - b.mean_cents) / b.mean_cents) * 1000) / 10 : null };

  const dates = used.map((c) => c.retrieved_date).sort();
  return {
    query: q, matched: matched.length, included: used.length, stats, by_price_type: byType, trend,
    newest_date: dates.at(-1) ?? null, oldest_date: dates[0] ?? null,
    comps: hits.slice(0, MAX_LIST), truncated: hits.length > MAX_LIST, facets: facets(used),
  };
}

/** For each attribute, the values among the included comps with their counts and average price: shows how to narrow. */
function facets(used: Comp[]): Record<string, FacetValue[]> {
  const out: Record<string, FacetValue[]> = {};
  const add = (name: string, pick: (c: Comp) => string | undefined) => {
    const g = new Map<string, number[]>();
    for (const c of used) { const v = pick(c); if (v) g.set(v, [...(g.get(v) ?? []), c.unit_price_cents]); }
    if (g.size < 2) return; // a single value can't narrow anything
    out[name] = [...g].map(([value, ps]) => ({ value, count: ps.length, mean_cents: Math.round(ps.reduce((a, x) => a + x, 0) / ps.length) }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)).slice(0, 12);
  };
  const kinds = new Set(used.map((c) => c.kind));
  if (kinds.size > 1) add('kind', (c) => c.kind);
  add('manufacturer', (c) => c.manufacturer);
  add('condition', (c) => c.condition);
  add('price_type', (c) => c.price_type);
  add('source', (c) => c.source);
  if (kinds.size === 1) {
    const def = typeDef([...kinds][0]);
    for (const f of def?.fields ?? []) add(`spec.${f.key}`, (c) => (c.specs[f.key] === undefined ? undefined : String(c.specs[f.key])));
  }
  return out;
}

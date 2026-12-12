import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { KINDS, validateSpecs, type Specs } from '../itemTypes.ts';
import { asObject, date, float, int, oneOf, text, type Obj } from '../validate.ts';
import { createPurchaseRaw } from './purchases.ts';

export const LISTING_STATUSES = ['watching', 'planning', 'bought', 'passed'] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export interface ListingItem {
  id: number;
  listing_id: number;
  description: string;
  details: string;
  kind: string;
  manufacturer: string;
  model: string;
  specs: Specs;
  condition: string;
  quantity: number;
  est_value_cents: number | null;
}

export interface Listing {
  id: number;
  title: string;
  link: string;
  source: string;
  seller: string;
  place: string;
  distance_miles: number | null;
  ask_cents: number | null;
  listed_date: string | null;
  viewed_date: string | null;
  status: ListingStatus;
  notes: string;
  purchase_id: number | null;
  created_at: string;
}

export interface ListingView extends Listing {
  items: ListingItem[];
  est_total_cents: number | null; // sum of est x qty over items that have an estimate
  items_without_est: number;
  margin_cents: number | null; // est_total - ask, when both are known
}

const hydrate = (row: unknown): ListingItem => {
  const r = row as Omit<ListingItem, 'specs'> & { specs: string };
  let specs: Specs = {};
  try { specs = JSON.parse(r.specs || '{}'); } catch { /* corrupt: treat as empty */ }
  return { ...r, specs };
};

function view(db: DB, l: Listing): ListingView {
  const items = db.prepare('SELECT * FROM listing_items WHERE listing_id = ? ORDER BY id').all(l.id).map(hydrate);
  const withEst = items.filter((i) => i.est_value_cents !== null);
  const est = withEst.length ? withEst.reduce((a, i) => a + (i.est_value_cents as number) * i.quantity, 0) : null;
  return {
    ...l, items, est_total_cents: est, items_without_est: items.length - withEst.length,
    margin_cents: est !== null && l.ask_cents !== null ? est - l.ask_cents : null,
  };
}

export function getListing(db: DB, id: number): ListingView {
  const row = db.prepare('SELECT * FROM listings WHERE id = ?').get(id) as Listing | undefined;
  if (!row) throw notFound('listing', id);
  return view(db, row);
}

export function listListings(db: DB, f: { status?: string; kind?: string; source?: string; q?: string; max_ask_cents?: number } = {}): ListingView[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.status) { where.push('l.status = ?'); args.push(f.status); }
  if (f.source) { where.push('l.source = ?'); args.push(f.source); }
  if (f.max_ask_cents !== undefined) { where.push('l.ask_cents <= ?'); args.push(f.max_ask_cents); }
  if (f.kind) { where.push('EXISTS (SELECT 1 FROM listing_items i WHERE i.listing_id = l.id AND i.kind = ?)'); args.push(f.kind); }
  if (f.q) {
    const like = `%${f.q}%`;
    where.push(`(l.title LIKE ? OR l.seller LIKE ? OR l.place LIKE ? OR l.notes LIKE ? OR EXISTS (
      SELECT 1 FROM listing_items i WHERE i.listing_id = l.id AND
        (i.description LIKE ? OR i.manufacturer LIKE ? OR i.model LIKE ? OR i.details LIKE ?)))`);
    args.push(like, like, like, like, like, like, like, like);
  }
  const sql = `SELECT l.* FROM listings l ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY COALESCE(l.viewed_date, l.created_at) DESC, l.id DESC`;
  return (db.prepare(sql).all(...args) as unknown as Listing[]).map((l) => view(db, l));
}

interface ItemRow {
  description: string; details: string; kind: string; manufacturer: string; model: string;
  specs: string; condition: string; quantity: number; est: number | null;
}

function parseItems(raw: unknown): ItemRow[] {
  if (!Array.isArray(raw)) throw badRequest('items must be an array');
  if (raw.length > 100) throw badRequest('too many items');
  return raw.map((r) => {
    const o: Obj = asObject(r);
    const kind = oneOf(o, 'kind', KINDS) ?? 'other';
    const manufacturer = text(o, 'manufacturer', { max: 100 }) ?? '';
    const model = text(o, 'model', { max: 200 }) ?? '';
    const description = text(o, 'description', { max: 300 }) || [manufacturer, model].filter(Boolean).join(' ');
    if (!description) throw badRequest('each item needs a description (or a manufacturer and model)');
    return {
      description, details: text(o, 'details') ?? '', kind, manufacturer, model,
      specs: JSON.stringify(validateSpecs(kind, o.specs)), condition: text(o, 'condition', { max: 200 }) ?? '',
      quantity: int(o, 'quantity', { min: 1, max: 10_000 }) ?? 1, est: int(o, 'est_value_cents') ?? null,
    };
  });
}

function insertItems(db: DB, listingId: number, rows: ItemRow[]): void {
  const ins = db.prepare(
    `INSERT INTO listing_items (listing_id, description, details, kind, manufacturer, model, specs, condition, quantity, est_value_cents)
     VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const r of rows) ins.run(listingId, r.description, r.details, r.kind, r.manufacturer, r.model, r.specs, r.condition, r.quantity, r.est);
}

export function createListing(db: DB, body: unknown): ListingView {
  return tx(db, () => {
    const o = asObject(body);
    const status = oneOf(o, 'status', LISTING_STATUSES) ?? 'watching';
    if (status === 'bought') throw badRequest("status 'bought' is set by converting the listing to a purchase");
    const items = o.items === undefined ? [] : parseItems(o.items);
    const res = db.prepare(
      `INSERT INTO listings (title, link, source, seller, place, distance_miles, ask_cents, listed_date, viewed_date, status, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      text(o, 'title', { required: true, max: 300 })!, text(o, 'link', { max: 1000 }) ?? '', text(o, 'source', { max: 100 }) ?? '',
      text(o, 'seller', { max: 200 }) ?? '', text(o, 'place', { max: 200 }) ?? '', float(o, 'distance_miles') ?? null,
      int(o, 'ask_cents') ?? null, date(o, 'listed_date') ?? null, date(o, 'viewed_date') ?? new Date().toISOString().slice(0, 10),
      status, text(o, 'notes') ?? '',
    );
    const id = Number(res.lastInsertRowid);
    insertItems(db, id, items);
    return getListing(db, id);
  });
}

/** PATCH. If `items` is sent it replaces the whole component list. A bought listing keeps its items. */
export function updateListing(db: DB, id: number, body: unknown): ListingView {
  return tx(db, () => {
    const cur = getListing(db, id);
    const o = asObject(body);
    const status = oneOf(o, 'status', LISTING_STATUSES) ?? cur.status;
    if (status === 'bought' && cur.status !== 'bought') throw badRequest("status 'bought' is set by converting the listing to a purchase");
    if (cur.status === 'bought' && status !== 'bought') throw conflict('this listing was converted to a purchase; delete that purchase to reopen it');
    if (cur.status === 'bought' && 'items' in o) throw conflict('a bought listing\'s components live on the purchase now');
    const title = text(o, 'title', { max: 300 }) ?? cur.title;
    if (!title) throw badRequest('title must not be empty');
    db.prepare(
      `UPDATE listings SET title=?, link=?, source=?, seller=?, place=?, distance_miles=?, ask_cents=?, listed_date=?, viewed_date=?, status=?, notes=? WHERE id=?`,
    ).run(
      title, text(o, 'link', { max: 1000 }) ?? cur.link, text(o, 'source', { max: 100 }) ?? cur.source,
      text(o, 'seller', { max: 200 }) ?? cur.seller, text(o, 'place', { max: 200 }) ?? cur.place,
      'distance_miles' in o ? (float(o, 'distance_miles') ?? null) : cur.distance_miles,
      'ask_cents' in o ? (int(o, 'ask_cents') ?? null) : cur.ask_cents,
      'listed_date' in o ? (date(o, 'listed_date') ?? null) : cur.listed_date,
      'viewed_date' in o ? (date(o, 'viewed_date') ?? null) : cur.viewed_date,
      status, text(o, 'notes') ?? cur.notes, id,
    );
    if ('items' in o) {
      const rows = parseItems(o.items);
      db.prepare('DELETE FROM listing_items WHERE listing_id = ?').run(id);
      insertItems(db, id, rows);
    }
    return getListing(db, id);
  });
}

export function deleteListing(db: DB, id: number): void {
  tx(db, () => {
    getListing(db, id);
    db.prepare('DELETE FROM listing_items WHERE listing_id = ?').run(id);
    db.prepare('DELETE FROM listings WHERE id = ?').run(id);
  });
}

/** Turn a listing into a purchase: its components become the purchase's items. body: { date, paid_cents, notes? } */
export function convertToPurchase(db: DB, id: number, body: unknown) {
  return tx(db, () => {
    const l = getListing(db, id);
    if (l.status === 'bought') throw conflict('this listing is already a purchase');
    const o = asObject(body);
    const purchase = createPurchaseRaw(db, {
      date: date(o, 'date', { required: true }),
      description: l.title, source: l.source, link: l.link, seller: l.seller, ask_cents: l.ask_cents,
      paid_cents: int(o, 'paid_cents', { required: true }),
      notes: text(o, 'notes') ?? l.notes,
      items: l.items.map((i) => ({
        description: i.description, details: i.details, kind: i.kind, manufacturer: i.manufacturer, model: i.model,
        specs: i.specs, condition: i.condition, quantity: i.quantity, est_value_cents: i.est_value_cents,
      })),
    });
    db.prepare("UPDATE listings SET status = 'bought', purchase_id = ? WHERE id = ?").run(purchase.id, id);
    return { listing: getListing(db, id), purchase };
  });
}

import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { asObject, date, int, text } from '../validate.ts';
import { createItemRaw, hydrateItem, reallocatePurchase, type Item } from './items.ts';

export interface Purchase {
  id: number;
  date: string;
  description: string;
  source: string;
  link: string;
  seller: string;
  ask_cents: number | null;
  paid_cents: number;
  notes: string;
  created_at: string;
}

export interface PurchaseView extends Purchase {
  item_count: number;
  basis_sold_cents: number;
  basis_unsold_cents: number;
  basis_discarded_cents: number;
}

const VIEW_SQL = `
  SELECT p.*,
    (SELECT COUNT(*) FROM items i WHERE i.purchase_id = p.id) AS item_count,
    (SELECT COALESCE(SUM(cost_basis_cents),0) FROM items i WHERE i.purchase_id = p.id AND i.status = 'sold') AS basis_sold_cents,
    (SELECT COALESCE(SUM(cost_basis_cents),0) FROM items i WHERE i.purchase_id = p.id AND i.status NOT IN ('sold','discarded')) AS basis_unsold_cents,
    (SELECT COALESCE(SUM(cost_basis_cents),0) FROM items i WHERE i.purchase_id = p.id AND i.status = 'discarded') AS basis_discarded_cents
  FROM purchases p`;

export function listPurchases(db: DB): PurchaseView[] {
  return db.prepare(`${VIEW_SQL} ORDER BY p.date DESC, p.id DESC`).all() as unknown as PurchaseView[];
}

export function getPurchase(db: DB, id: number): PurchaseView & { items: Item[] } {
  const row = db.prepare(`${VIEW_SQL} WHERE p.id = ?`).get(id) as PurchaseView | undefined;
  if (!row) throw notFound('purchase', id);
  const items = db.prepare('SELECT * FROM items WHERE purchase_id = ? ORDER BY id').all(id).map(hydrateItem);
  return { ...row, items };
}

export const createPurchase = (db: DB, body: unknown) => tx(db, () => createPurchaseRaw(db, body));

/** Not wrapped in a transaction; callers that already hold one (e.g. listing conversion) use this. */
export function createPurchaseRaw(db: DB, body: unknown) {
  const o = asObject(body);
  const res = db.prepare(
    'INSERT INTO purchases (date, description, source, link, seller, ask_cents, paid_cents, notes) VALUES (?,?,?,?,?,?,?,?)',
  ).run(
    date(o, 'date', { required: true })!,
    text(o, 'description', { required: true, max: 300 })!,
    text(o, 'source', { max: 100 }) ?? '',
    text(o, 'link', { max: 1000 }) ?? '',
    text(o, 'seller', { max: 200 }) ?? '',
    int(o, 'ask_cents') ?? null,
    int(o, 'paid_cents', { required: true })!,
    text(o, 'notes') ?? '',
  );
  const id = Number(res.lastInsertRowid);
  if (o.items !== undefined) {
    if (!Array.isArray(o.items)) throw badRequest('items must be an array');
    for (const it of o.items) createItemRaw(db, { ...asObject(it), purchase_id: id });
  }
  return getPurchase(db, id);
}

export function updatePurchase(db: DB, id: number, body: unknown) {
  return tx(db, () => {
    const cur = getPurchase(db, id);
    const o = asObject(body);
    const paid = int(o, 'paid_cents') ?? cur.paid_cents;
    const description = text(o, 'description', { max: 300 }) ?? cur.description;
    if (!description) throw badRequest('description must not be empty');
    db.prepare(
      'UPDATE purchases SET date=?, description=?, source=?, link=?, seller=?, ask_cents=?, paid_cents=?, notes=? WHERE id=?',
    ).run(
      date(o, 'date') ?? cur.date,
      description,
      text(o, 'source', { max: 100 }) ?? cur.source,
      text(o, 'link', { max: 1000 }) ?? cur.link,
      text(o, 'seller', { max: 200 }) ?? cur.seller,
      'ask_cents' in o ? (int(o, 'ask_cents') ?? null) : cur.ask_cents,
      paid,
      text(o, 'notes') ?? cur.notes,
      id,
    );
    if (paid !== cur.paid_cents) reallocatePurchase(db, id);
    return getPurchase(db, id);
  });
}

export function deletePurchase(db: DB, id: number): void {
  tx(db, () => {
    getPurchase(db, id);
    const sold = db.prepare("SELECT COUNT(*) AS n FROM items WHERE purchase_id = ? AND status = 'sold'").get(id) as { n: number };
    if (sold.n > 0) throw conflict('purchase has sold items; delete those sales first');
    db.prepare('DELETE FROM items WHERE purchase_id = ?').run(id);
    // A listing that was converted into this purchase goes back to being a plan.
    db.prepare("UPDATE listings SET purchase_id = NULL, status = 'planning' WHERE purchase_id = ?").run(id);
    db.prepare('DELETE FROM purchases WHERE id = ?').run(id);
  });
}

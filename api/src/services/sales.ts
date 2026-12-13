import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { badRequest, notFound } from '../errors.ts';
import { asObject, date, int, text } from '../validate.ts';
import { getItem, hydrateItem, splitItemRaw, type Item } from './items.ts';

export interface Sale {
  id: number;
  date: string;
  platform: string;
  price_cents: number;
  fees_cents: number;
  shipping_cents: number;
  notes: string;
  created_at: string;
}

export interface SaleView extends Sale {
  earnings_cents: number; // price - fees - shipping
  cost_basis_cents: number; // basis of the items sold
  profit_cents: number; // earnings - cost basis
  items: Item[];
}

function view(db: DB, s: Sale): SaleView {
  const items = db.prepare(
    'SELECT i.* FROM items i JOIN sale_items si ON si.item_id = i.id WHERE si.sale_id = ? ORDER BY i.id',
  ).all(s.id).map(hydrateItem);
  const cost = items.reduce((a, i) => a + i.cost_basis_cents, 0);
  const earnings = s.price_cents - s.fees_cents - s.shipping_cents;
  return { ...s, earnings_cents: earnings, cost_basis_cents: cost, profit_cents: earnings - cost, items };
}

export function getSale(db: DB, id: number): SaleView {
  const s = db.prepare('SELECT * FROM sales WHERE id = ?').get(id) as Sale | undefined;
  if (!s) throw notFound('sale', id);
  return view(db, s);
}

export function listSales(db: DB): SaleView[] {
  const rows = db.prepare('SELECT * FROM sales ORDER BY date DESC, id DESC').all() as unknown as Sale[];
  return rows.map((s) => view(db, s));
}

/**
 * body.items: [{ item_id, quantity? }]. quantity less than the row's quantity splits the row;
 * only the split-off units go on the sale.
 */
export function createSale(db: DB, body: unknown): SaleView {
  return tx(db, () => {
    const o = asObject(body);
    const price = int(o, 'price_cents', { required: true })!;
    const fees = int(o, 'fees_cents') ?? 0;
    const shipping = int(o, 'shipping_cents') ?? 0;
    if (!Array.isArray(o.items) || o.items.length === 0) throw badRequest('items must be a non-empty array');
    const res = db.prepare(
      'INSERT INTO sales (date, platform, price_cents, fees_cents, shipping_cents, notes) VALUES (?,?,?,?,?,?)',
    ).run(
      date(o, 'date', { required: true })!,
      text(o, 'platform', { max: 100 }) ?? '',
      price, fees, shipping,
      text(o, 'notes') ?? '',
    );
    const saleId = Number(res.lastInsertRowid);
    const seen = new Set<number>();
    for (const raw of o.items) {
      const line = asObject(raw);
      const itemId = int(line, 'item_id', { required: true, min: 1 })!;
      if (seen.has(itemId)) throw badRequest(`item ${itemId} listed twice`);
      seen.add(itemId);
      let item = getItem(db, itemId);
      if (item.status === 'sold') throw badRequest(`item ${itemId} is already sold`);
      if (item.status === 'discarded') throw badRequest(`item ${itemId} is discarded`);
      const qty = int(line, 'quantity', { min: 1 });
      if (qty !== undefined) {
        if (qty > item.quantity) throw badRequest(`item ${itemId} has only ${item.quantity} units`);
        if (qty < item.quantity) item = splitItemRaw(db, itemId, qty);
      }
      db.prepare('INSERT INTO sale_items (sale_id, item_id) VALUES (?,?)').run(saleId, item.id);
      db.prepare("UPDATE items SET status = 'sold' WHERE id = ?").run(item.id);
    }
    return getSale(db, saleId);
  });
}

/** Edit sale fields only. To change which items were sold, delete and re-record the sale. */
export function updateSale(db: DB, id: number, body: unknown): SaleView {
  return tx(db, () => {
    const cur = getSale(db, id);
    const o = asObject(body);
    if ('items' in o) throw badRequest('items cannot be edited; delete the sale and record it again');
    db.prepare('UPDATE sales SET date=?, platform=?, price_cents=?, fees_cents=?, shipping_cents=?, notes=? WHERE id=?').run(
      date(o, 'date') ?? cur.date,
      text(o, 'platform', { max: 100 }) ?? cur.platform,
      int(o, 'price_cents') ?? cur.price_cents,
      int(o, 'fees_cents') ?? cur.fees_cents,
      int(o, 'shipping_cents') ?? cur.shipping_cents,
      text(o, 'notes') ?? cur.notes,
      id,
    );
    return getSale(db, id);
  });
}

/** Deleting a sale returns its items to stock as 'held' (or 'in-build' if they are still in a build). Split rows are not re-merged. */
export function deleteSale(db: DB, id: number): void {
  tx(db, () => {
    getSale(db, id);
    db.prepare("UPDATE items SET status = CASE WHEN build_id IS NULL THEN 'held' ELSE 'in-build' END WHERE id IN (SELECT item_id FROM sale_items WHERE sale_id = ?)").run(id);
    db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
    db.prepare('DELETE FROM sales WHERE id = ?').run(id);
  });
}

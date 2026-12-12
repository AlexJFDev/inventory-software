import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { allocate } from '../allocate.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { asObject, int, oneOf, text, type Obj } from '../validate.ts';

export const STATUSES = ['held', 'in-build', 'listed', 'sold', 'discarded'] as const;
export type ItemStatus = (typeof STATUSES)[number];

export interface Item {
  id: number;
  purchase_id: number | null;
  description: string;
  details: string;
  kind: string;
  condition: string;
  quantity: number;
  status: ItemStatus;
  location: string;
  est_value_cents: number | null;
  cost_basis_cents: number;
  created_at: string;
}

export function getItem(db: DB, id: number): Item {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Item | undefined;
  if (!row) throw notFound('item', id);
  return row;
}

export function listItems(db: DB, f: { status?: string; purchase_id?: number; q?: string } = {}): Item[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.status) { where.push('status = ?'); args.push(f.status); }
  if (f.purchase_id !== undefined) { where.push('purchase_id = ?'); args.push(f.purchase_id); }
  if (f.q) { where.push('(description LIKE ? OR details LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`); }
  const sql = `SELECT * FROM items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
  return db.prepare(sql).all(...args) as unknown as Item[];
}

/** Re-split a purchase's price over its items: by est value x qty, or by qty if no estimates. */
export function reallocatePurchase(db: DB, purchaseId: number): void {
  const p = db.prepare('SELECT paid_cents FROM purchases WHERE id = ?').get(purchaseId) as { paid_cents: number } | undefined;
  if (!p) throw notFound('purchase', purchaseId);
  const items = db.prepare('SELECT id, quantity, est_value_cents FROM items WHERE purchase_id = ? ORDER BY id')
    .all(purchaseId) as unknown as { id: number; quantity: number; est_value_cents: number | null }[];
  if (!items.length) return;
  const byValue = items.map((i) => (i.est_value_cents ?? 0) * i.quantity);
  const weights = byValue.some((w) => w > 0) ? byValue : items.map((i) => i.quantity);
  const basis = allocate(p.paid_cents, weights);
  const upd = db.prepare('UPDATE items SET cost_basis_cents = ? WHERE id = ?');
  items.forEach((it, n) => upd.run(basis[n], it.id));
}

export function createItemRaw(db: DB, body: unknown): Item {
  const o: Obj = asObject(body);
  const purchaseId = int(o, 'purchase_id', { min: 1 });
  const status = oneOf(o, 'status', STATUSES) ?? 'held';
  if (status === 'sold') throw badRequest("status 'sold' is set by recording a sale");
  if (purchaseId !== undefined && !db.prepare('SELECT 1 FROM purchases WHERE id = ?').get(purchaseId)) {
    throw notFound('purchase', purchaseId);
  }
  const manualBasis = int(o, 'cost_basis_cents');
  if (manualBasis !== undefined && purchaseId !== undefined) {
    throw badRequest('cost_basis_cents is allocated automatically for items that belong to a purchase');
  }
  const res = db.prepare(
    `INSERT INTO items (purchase_id, description, details, kind, condition, quantity, status, location, est_value_cents, cost_basis_cents)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    purchaseId ?? null,
    text(o, 'description', { required: true, max: 300 })!,
    text(o, 'details') ?? '',
    text(o, 'kind', { max: 40 }) ?? 'other',
    text(o, 'condition', { max: 200 }) ?? '',
    int(o, 'quantity', { min: 1, max: 10_000 }) ?? 1,
    status,
    text(o, 'location', { max: 200 }) ?? '',
    int(o, 'est_value_cents') ?? null,
    manualBasis ?? 0,
  );
  const id = Number(res.lastInsertRowid);
  if (purchaseId !== undefined) reallocatePurchase(db, purchaseId);
  return getItem(db, id);
}

export const createItem = (db: DB, body: unknown): Item => tx(db, () => createItemRaw(db, body));

export function updateItem(db: DB, id: number, body: unknown): Item {
  return tx(db, () => {
    const cur = getItem(db, id);
    const o = asObject(body);
    const sold = cur.status === 'sold';
    const status = oneOf(o, 'status', STATUSES);
    if (status === 'sold' && !sold) throw badRequest("status 'sold' is set by recording a sale");
    if (sold && status !== undefined && status !== 'sold') throw conflict('item is part of a sale; delete the sale to release it');
    const quantity = int(o, 'quantity', { min: 1, max: 10_000 });
    if (sold && quantity !== undefined && quantity !== cur.quantity) throw conflict('cannot change quantity of a sold item');
    if (int(o, 'cost_basis_cents') !== undefined && cur.purchase_id !== null) {
      throw badRequest('cost_basis_cents is allocated automatically for items that belong to a purchase');
    }
    const next = {
      description: text(o, 'description', { max: 300 }) ?? cur.description,
      details: text(o, 'details') ?? cur.details,
      kind: text(o, 'kind', { max: 40 }) ?? cur.kind,
      condition: text(o, 'condition', { max: 200 }) ?? cur.condition,
      location: text(o, 'location', { max: 200 }) ?? cur.location,
      quantity: quantity ?? cur.quantity,
      status: status ?? cur.status,
      est: 'est_value_cents' in o ? (int(o, 'est_value_cents') ?? null) : cur.est_value_cents,
      basis: int(o, 'cost_basis_cents') ?? cur.cost_basis_cents,
    };
    if (!next.description) throw badRequest('description must not be empty');
    db.prepare(
      `UPDATE items SET description=?, details=?, kind=?, condition=?, location=?, quantity=?, status=?,
         est_value_cents=?, cost_basis_cents=? WHERE id=?`,
    ).run(next.description, next.details, next.kind, next.condition, next.location, next.quantity,
      next.status, next.est, next.basis, id);
    if (cur.purchase_id !== null && (quantity !== undefined || 'est_value_cents' in o)) {
      reallocatePurchase(db, cur.purchase_id);
    }
    return getItem(db, id);
  });
}

export function deleteItem(db: DB, id: number): void {
  tx(db, () => {
    const cur = getItem(db, id);
    if (db.prepare('SELECT 1 FROM sale_items WHERE item_id = ?').get(id)) {
      throw conflict('item is part of a sale; delete the sale first');
    }
    db.prepare('DELETE FROM items WHERE id = ?').run(id);
    if (cur.purchase_id !== null) reallocatePurchase(db, cur.purchase_id);
  });
}

/** Split `quantity` units off item `id` into a new row. Basis is divided exactly. Returns the new row. */
export function splitItemRaw(db: DB, id: number, quantity: number): Item {
  const cur = getItem(db, id);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity >= cur.quantity) {
    throw badRequest(`split quantity must be between 1 and ${cur.quantity - 1}`);
  }
  const [moved, kept] = allocate(cur.cost_basis_cents, [quantity, cur.quantity - quantity]);
  db.prepare('UPDATE items SET quantity = ?, cost_basis_cents = ? WHERE id = ?')
    .run(cur.quantity - quantity, kept, id);
  const res = db.prepare(
    `INSERT INTO items (purchase_id, description, details, kind, condition, quantity, status, location, est_value_cents, cost_basis_cents)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(cur.purchase_id, cur.description, cur.details, cur.kind, cur.condition, quantity,
    cur.status, cur.location, cur.est_value_cents, moved);
  return getItem(db, Number(res.lastInsertRowid));
}

export const splitItem = (db: DB, id: number, quantity: number): Item => tx(db, () => splitItemRaw(db, id, quantity));

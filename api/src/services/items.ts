import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { allocate } from '../allocate.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { KINDS, validateSpecs, type Specs } from '../itemTypes.ts';
import { asObject, int, oneOf, text, type Obj } from '../validate.ts';

export const STATUSES = ['held', 'in-build', 'listed', 'sold', 'discarded'] as const;
export type ItemStatus = (typeof STATUSES)[number];

export interface Item {
  id: number;
  purchase_id: number | null;
  description: string;
  details: string; // open-ended notes
  kind: string;
  manufacturer: string;
  model: string;
  serial_number: string;
  specs: Specs;
  condition: string;
  quantity: number;
  status: ItemStatus;
  location: string;
  est_value_cents: number | null;
  cost_basis_cents: number;
  build_id: number | null; // the build this part is used in
  created_at: string;
}

/** Turn a raw items row (specs stored as JSON text) into an Item. Use for every query that returns items. */
export function hydrateItem(row: unknown): Item {
  const r = row as Omit<Item, 'specs'> & { specs: string };
  let specs: Specs = {};
  try { specs = JSON.parse(r.specs || '{}'); } catch { /* corrupt JSON: treat as empty */ }
  return { ...r, specs };
}

export function getItem(db: DB, id: number): Item {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  if (!row) throw notFound('item', id);
  return hydrateItem(row);
}

export function listItems(db: DB, f: { status?: string; purchase_id?: number; build_id?: number; q?: string; kind?: string; serial?: string } = {}): Item[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.status) { where.push('status = ?'); args.push(f.status); }
  if (f.kind) { where.push('kind = ?'); args.push(f.kind); }
  if (f.serial) { where.push('serial_number = ? COLLATE NOCASE'); args.push(f.serial); }
  if (f.purchase_id !== undefined) { where.push('purchase_id = ?'); args.push(f.purchase_id); }
  if (f.build_id !== undefined) { where.push('build_id = ?'); args.push(f.build_id); }
  if (f.q) {
    where.push('(description LIKE ? OR details LIKE ? OR manufacturer LIKE ? OR model LIKE ? OR serial_number LIKE ?)');
    args.push(...Array<string>(5).fill(`%${f.q}%`));
  }
  const sql = `SELECT * FROM items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
  return db.prepare(sql).all(...args).map(hydrateItem);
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

/** "Manufacturer Model", used when no description is given. */
const autoDescription = (manufacturer: string, model: string) => [manufacturer, model].filter(Boolean).join(' ');

function checkSerial(serial: string, quantity: number): void {
  if (serial && quantity > 1) throw badRequest('a serial number identifies one unit; split the row so each serialised unit has quantity 1');
}

export function createItemRaw(db: DB, body: unknown): Item {
  const o: Obj = asObject(body);
  const purchaseId = int(o, 'purchase_id', { min: 1 });
  const buildId = int(o, 'build_id', { min: 1 });
  const status = oneOf(o, 'status', STATUSES) ?? (buildId !== undefined ? 'in-build' : 'held');
  if (status === 'sold') throw badRequest("status 'sold' is set by recording a sale");
  if (buildId !== undefined) {
    if (!db.prepare('SELECT 1 FROM builds WHERE id = ?').get(buildId)) throw notFound('build', buildId);
    if (status === 'held' || status === 'listed') throw badRequest(`an item in a build is 'in-build', not '${status}'`);
  }
  if (purchaseId !== undefined && !db.prepare('SELECT 1 FROM purchases WHERE id = ?').get(purchaseId)) {
    throw notFound('purchase', purchaseId);
  }
  const manualBasis = int(o, 'cost_basis_cents');
  if (manualBasis !== undefined && purchaseId !== undefined) {
    throw badRequest('cost_basis_cents is allocated automatically for items that belong to a purchase');
  }
  const kind = oneOf(o, 'kind', KINDS) ?? 'other';
  const manufacturer = text(o, 'manufacturer', { max: 100 }) ?? '';
  const model = text(o, 'model', { max: 200 }) ?? '';
  const serial = text(o, 'serial_number', { max: 100 }) ?? '';
  const quantity = int(o, 'quantity', { min: 1, max: 10_000 }) ?? 1;
  checkSerial(serial, quantity);
  const description = text(o, 'description', { max: 300 }) || autoDescription(manufacturer, model);
  if (!description) throw badRequest('description is required (or give a manufacturer and model)');
  const res = db.prepare(
    `INSERT INTO items (purchase_id, description, details, kind, manufacturer, model, serial_number, specs, condition,
       quantity, status, location, est_value_cents, cost_basis_cents, build_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    purchaseId ?? null, description, text(o, 'details') ?? '', kind, manufacturer, model, serial,
    JSON.stringify(validateSpecs(kind, o.specs)),
    text(o, 'condition', { max: 200 }) ?? '', quantity, status,
    text(o, 'location', { max: 200 }) ?? '', int(o, 'est_value_cents') ?? null, manualBasis ?? 0, buildId ?? null,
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
    // Build membership: set build_id to join a build, null to leave one. A part that is back in stock
    // (held / listed) is not in a build, and joining a build marks a held or listed part 'in-build'.
    let buildId = cur.build_id;
    if ('build_id' in o) {
      const b = o.build_id === null ? null : int(o, 'build_id', { min: 1 })!;
      if (b !== null && !db.prepare('SELECT 1 FROM builds WHERE id = ?').get(b)) throw notFound('build', b);
      if (sold && b !== cur.build_id) throw conflict('item is part of a sale; delete the sale to move it');
      buildId = b;
    }
    let nextStatus: ItemStatus = status ?? cur.status;
    if (!sold) {
      if (buildId !== null && buildId !== cur.build_id && status === undefined && (cur.status === 'held' || cur.status === 'listed')) nextStatus = 'in-build';
      if (buildId === null && cur.build_id !== null && status === undefined && cur.status === 'in-build') nextStatus = 'held';
      if (buildId !== null && (nextStatus === 'held' || nextStatus === 'listed')) {
        if ('build_id' in o && o.build_id !== null && status !== undefined) throw badRequest(`an item in a build is 'in-build', not '${status}'`);
        buildId = null; // status moved it back to stock
      }
    }
    const kind = oneOf(o, 'kind', KINDS) ?? cur.kind;
    // Changing the type without sending new specs clears the old ones (their fields no longer apply).
    const specs = 'specs' in o ? validateSpecs(kind, o.specs) : kind === cur.kind ? cur.specs : {};
    const next = {
      description: text(o, 'description', { max: 300 }) ?? cur.description,
      details: text(o, 'details') ?? cur.details,
      manufacturer: text(o, 'manufacturer', { max: 100 }) ?? cur.manufacturer,
      model: text(o, 'model', { max: 200 }) ?? cur.model,
      serial: text(o, 'serial_number', { max: 100 }) ?? cur.serial_number,
      condition: text(o, 'condition', { max: 200 }) ?? cur.condition,
      location: text(o, 'location', { max: 200 }) ?? cur.location,
      quantity: quantity ?? cur.quantity,
      status: nextStatus,
      est: 'est_value_cents' in o ? (int(o, 'est_value_cents') ?? null) : cur.est_value_cents,
      basis: int(o, 'cost_basis_cents') ?? cur.cost_basis_cents,
    };
    if (!next.description) next.description = autoDescription(next.manufacturer, next.model);
    if (!next.description) throw badRequest('description must not be empty');
    checkSerial(next.serial, next.quantity);
    db.prepare(
      `UPDATE items SET description=?, details=?, kind=?, manufacturer=?, model=?, serial_number=?, specs=?, condition=?,
         location=?, quantity=?, status=?, est_value_cents=?, cost_basis_cents=?, build_id=? WHERE id=?`,
    ).run(next.description, next.details, kind, next.manufacturer, next.model, next.serial, JSON.stringify(specs),
      next.condition, next.location, next.quantity, next.status, next.est, next.basis, buildId, id);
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
  // Rows with quantity > 1 never carry a serial number, so none is copied.
  const res = db.prepare(
    `INSERT INTO items (purchase_id, description, details, kind, manufacturer, model, serial_number, specs, condition,
       quantity, status, location, est_value_cents, cost_basis_cents, build_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(cur.purchase_id, cur.description, cur.details, cur.kind, cur.manufacturer, cur.model, '',
    JSON.stringify(cur.specs), cur.condition, quantity, cur.status, cur.location, cur.est_value_cents, moved, cur.build_id);
  return getItem(db, Number(res.lastInsertRowid));
}

export const splitItem = (db: DB, id: number, quantity: number): Item => tx(db, () => splitItemRaw(db, id, quantity));

import type { DB } from '../db/index.ts';
import { tx } from '../db/index.ts';
import { badRequest, notFound } from '../errors.ts';
import { asObject, date, int, oneOf, text } from '../validate.ts';
import { hydrateItem, type Item } from './items.ts';

export const BUILD_STATUSES = ['planning', 'sourcing', 'assembling', 'testing', 'complete'] as const;
export type BuildStatus = (typeof BUILD_STATUSES)[number];

/** What a desktop needs before it can run. A hint for the build page, not a rule: servers and mini PCs differ. */
export const ESSENTIAL_KINDS = ['cpu', 'motherboard', 'memory', 'storage', 'psu', 'case'] as const;

export interface Build {
  id: number;
  name: string;
  status: BuildStatus;
  target_price_cents: number | null;
  started_date: string | null;
  completed_date: string | null;
  notes: string;
  created_at: string;
}

export interface BuildView extends Build {
  part_count: number; // units, not rows; written-off parts are not counted
  cost_cents: number; // cost basis of the parts (written-off parts excluded)
  missing_kinds: string[]; // essentials with no part yet
  margin_cents: number | null; // target price - cost, when a target is set
}

export type BuildDetail = BuildView & { parts: Item[] };

const today = () => new Date().toISOString().slice(0, 10);

function view(db: DB, b: Build): BuildView {
  const rows = db.prepare('SELECT kind, quantity, cost_basis_cents FROM items WHERE build_id = ? AND status != ?')
    .all(b.id, 'discarded') as unknown as { kind: string; quantity: number; cost_basis_cents: number }[];
  const kinds = new Set(rows.map((r) => r.kind));
  const cost = rows.reduce((a, r) => a + r.cost_basis_cents, 0);
  return {
    ...b,
    part_count: rows.reduce((a, r) => a + r.quantity, 0),
    cost_cents: cost,
    missing_kinds: ESSENTIAL_KINDS.filter((k) => !kinds.has(k)),
    margin_cents: b.target_price_cents === null ? null : b.target_price_cents - cost,
  };
}

function getBuildRow(db: DB, id: number): Build {
  const b = db.prepare('SELECT * FROM builds WHERE id = ?').get(id) as Build | undefined;
  if (!b) throw notFound('build', id);
  return b;
}

export function getBuild(db: DB, id: number): BuildDetail {
  const parts = db.prepare('SELECT * FROM items WHERE build_id = ? ORDER BY id').all(id).map(hydrateItem);
  return { ...view(db, getBuildRow(db, id)), parts };
}

/** Unfinished builds first, newest first within each group. */
export function listBuilds(db: DB, f: { status?: string } = {}): BuildView[] {
  if (f.status !== undefined && !(BUILD_STATUSES as readonly string[]).includes(f.status)) {
    throw badRequest(`status must be one of ${BUILD_STATUSES.join(', ')}`);
  }
  const rows = (f.status
    ? db.prepare('SELECT * FROM builds WHERE status = ? ORDER BY id DESC').all(f.status)
    : db.prepare("SELECT * FROM builds ORDER BY status = 'complete', id DESC").all()) as unknown as Build[];
  return rows.map((b) => view(db, b));
}

/** Add parts (inventory item ids) to a build. Whole rows only; split a row first to use some of its units. */
function addParts(db: DB, buildId: number, ids: unknown): void {
  if (!Array.isArray(ids)) throw badRequest('item_ids must be an array of item ids');
  for (const raw of ids) {
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1) throw badRequest('item_ids must be positive integers');
    const it = db.prepare('SELECT id, status, build_id, description FROM items WHERE id = ?').get(raw) as
      { id: number; status: string; build_id: number | null; description: string } | undefined;
    if (!it) throw notFound('item', raw);
    if (it.status === 'sold' || it.status === 'discarded') throw badRequest(`item ${raw} is ${it.status}`);
    if (it.build_id !== null && it.build_id !== buildId) throw badRequest(`item ${raw} is already in build ${it.build_id}`);
    db.prepare("UPDATE items SET build_id = ?, status = 'in-build' WHERE id = ?").run(buildId, raw);
  }
}

/** Take parts out of a build and put them back in stock. Sold parts keep their build. */
function releaseWhere(db: DB, clause: string, ...args: (string | number)[]): void {
  db.prepare(`UPDATE items SET status = CASE WHEN status = 'in-build' THEN 'held' ELSE status END, build_id = NULL
              WHERE ${clause} AND status != 'sold'`).run(...args);
}

export function createBuild(db: DB, body: unknown): BuildDetail {
  return tx(db, () => {
    const o = asObject(body);
    const status = oneOf(o, 'status', BUILD_STATUSES) ?? 'planning';
    const res = db.prepare(
      'INSERT INTO builds (name, status, target_price_cents, started_date, completed_date, notes) VALUES (?,?,?,?,?,?)',
    ).run(
      text(o, 'name', { required: true, max: 200 })!, status,
      int(o, 'target_price_cents') ?? null,
      date(o, 'started_date') ?? (status === 'planning' || status === 'sourcing' ? null : today()),
      date(o, 'completed_date') ?? (status === 'complete' ? today() : null),
      text(o, 'notes') ?? '',
    );
    const id = Number(res.lastInsertRowid);
    if (o.item_ids !== undefined) addParts(db, id, o.item_ids);
    return getBuild(db, id);
  });
}

/**
 * Edit a build. item_ids adds parts; remove_item_ids puts parts back in stock. Moving a build to
 * 'assembling' (or later) stamps started_date, and to 'complete' stamps completed_date, unless given.
 */
export function updateBuild(db: DB, id: number, body: unknown): BuildDetail {
  return tx(db, () => {
    const cur = getBuildRow(db, id);
    const o = asObject(body);
    const status = oneOf(o, 'status', BUILD_STATUSES) ?? cur.status;
    const started = 'started_date' in o ? (date(o, 'started_date') ?? null)
      : cur.started_date ?? (status === 'planning' || status === 'sourcing' ? null : today());
    const completed = 'completed_date' in o ? (date(o, 'completed_date') ?? null)
      : status === 'complete' ? cur.completed_date ?? today() : null;
    db.prepare('UPDATE builds SET name=?, status=?, target_price_cents=?, started_date=?, completed_date=?, notes=? WHERE id=?').run(
      text(o, 'name', { max: 200 }) || cur.name, status,
      'target_price_cents' in o ? (int(o, 'target_price_cents') ?? null) : cur.target_price_cents,
      started, completed, text(o, 'notes') ?? cur.notes, id,
    );
    if (o.remove_item_ids !== undefined) {
      const ids = o.remove_item_ids;
      if (!Array.isArray(ids) || ids.some((n) => typeof n !== 'number' || !Number.isSafeInteger(n))) throw badRequest('remove_item_ids must be an array of item ids');
      for (const n of ids) releaseWhere(db, 'id = ? AND build_id = ?', n, id);
    }
    if (o.item_ids !== undefined) addParts(db, id, o.item_ids);
    return getBuild(db, id);
  });
}

/** Deleting a build puts its unsold parts back in stock; parts that were sold stay sold. */
export function deleteBuild(db: DB, id: number): void {
  tx(db, () => {
    getBuildRow(db, id);
    releaseWhere(db, 'build_id = ?', id);
    db.prepare('UPDATE items SET build_id = NULL WHERE build_id = ?').run(id); // sold parts
    db.prepare('DELETE FROM builds WHERE id = ?').run(id);
  });
}

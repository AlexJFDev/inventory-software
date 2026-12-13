import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { normalizeKind } from '../itemTypes.ts';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export type DB = DatabaseSync;

export function openDb(path: string): DB {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(schema);
  migrate(db);
  return db;
}

/** Bring databases created by older versions up to date. Tracked with PRAGMA user_version. */
function migrate(db: DB): void {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (version < 1) {
    const have = new Set((db.prepare('PRAGMA table_info(items)').all() as { name: string }[]).map((c) => c.name));
    const add: [string, string][] = [
      ['manufacturer', "TEXT NOT NULL DEFAULT ''"], ['model', "TEXT NOT NULL DEFAULT ''"],
      ['serial_number', "TEXT NOT NULL DEFAULT ''"], ['specs', "TEXT NOT NULL DEFAULT '{}'"],
    ];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [col, ddl] of add) if (!have.has(col)) db.exec(`ALTER TABLE items ADD COLUMN ${col} ${ddl}`);
      const kinds = db.prepare('SELECT DISTINCT kind FROM items').all() as { kind: string }[];
      const upd = db.prepare('UPDATE items SET kind = ? WHERE kind = ?');
      for (const { kind } of kinds) if (normalizeKind(kind) !== kind) upd.run(normalizeKind(kind), kind);
      db.exec('CREATE INDEX IF NOT EXISTS idx_items_serial ON items(serial_number)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind)');
      db.exec('PRAGMA user_version = 1');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (version < 2) {
    // Builds: items gain a build_id. (The builds table itself comes from schema.sql.)
    db.exec('BEGIN IMMEDIATE');
    try {
      const have = new Set((db.prepare('PRAGMA table_info(items)').all() as { name: string }[]).map((c) => c.name));
      if (!have.has('build_id')) db.exec('ALTER TABLE items ADD COLUMN build_id INTEGER REFERENCES builds(id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_items_build ON items(build_id)');
      db.exec('PRAGMA user_version = 2');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** Run fn in a transaction; roll back on any throw. Not re-entrant. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

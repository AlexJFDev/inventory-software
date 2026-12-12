-- Inventory schema (SQLite). Money is integer cents everywhere.
-- Derived figures (sale earnings/profit, on-hand cost) are computed on read, never stored.

CREATE TABLE IF NOT EXISTS purchases (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,              -- YYYY-MM-DD
  description TEXT NOT NULL,
  source      TEXT NOT NULL DEFAULT '',   -- e.g. facebook-marketplace, offerup
  link        TEXT NOT NULL DEFAULT '',
  seller      TEXT NOT NULL DEFAULT '',
  ask_cents   INTEGER CHECK (ask_cents IS NULL OR ask_cents >= 0),
  paid_cents  INTEGER NOT NULL CHECK (paid_cents >= 0),
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per stock line. quantity > 1 means identical units (e.g. 2 sticks of RAM).
-- est_value_cents is a per-unit, hand-typed estimate used only to split a purchase's
-- price across its items. cost_basis_cents is the TOTAL basis for the row.
CREATE TABLE IF NOT EXISTS items (
  id               INTEGER PRIMARY KEY,
  purchase_id      INTEGER REFERENCES purchases(id),
  description      TEXT NOT NULL,
  details          TEXT NOT NULL DEFAULT '',          -- open-ended notes
  kind             TEXT NOT NULL DEFAULT 'other',     -- see src/itemTypes.ts
  manufacturer     TEXT NOT NULL DEFAULT '',
  model            TEXT NOT NULL DEFAULT '',          -- model / part number, what you match comps on
  serial_number    TEXT NOT NULL DEFAULT '',          -- one unit only (quantity must be 1)
  specs            TEXT NOT NULL DEFAULT '{}',        -- JSON, validated against the kind's fields
  condition        TEXT NOT NULL DEFAULT '',
  quantity         INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  status           TEXT NOT NULL DEFAULT 'held'
                   CHECK (status IN ('held','in-build','listed','sold','discarded')),
  location         TEXT NOT NULL DEFAULT '',
  est_value_cents  INTEGER CHECK (est_value_cents IS NULL OR est_value_cents >= 0),
  cost_basis_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_basis_cents >= 0),
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_items_purchase ON items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);

CREATE TABLE IF NOT EXISTS sales (
  id             INTEGER PRIMARY KEY,
  date           TEXT NOT NULL,
  platform       TEXT NOT NULL DEFAULT '',
  price_cents    INTEGER NOT NULL CHECK (price_cents >= 0),
  fees_cents     INTEGER NOT NULL DEFAULT 0 CHECK (fees_cents >= 0),
  shipping_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0),
  notes          TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A whole item row is sold at once; selling part of a row splits it first.
CREATE TABLE IF NOT EXISTS sale_items (
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  item_id INTEGER NOT NULL UNIQUE REFERENCES items(id),
  PRIMARY KEY (sale_id, item_id)
);

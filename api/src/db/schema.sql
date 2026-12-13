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
  build_id         INTEGER REFERENCES builds(id),     -- the build this part is used in (index made in migrate())
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_items_purchase ON items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);

-- A machine being assembled. Its parts are inventory items with build_id set (see services/builds.ts).
CREATE TABLE IF NOT EXISTS builds (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'planning'
                     CHECK (status IN ('planning','sourcing','assembling','testing','complete')),
  target_price_cents INTEGER CHECK (target_price_cents IS NULL OR target_price_cents >= 0),  -- what you hope to sell it for
  started_date       TEXT,                    -- YYYY-MM-DD
  completed_date     TEXT,                    -- YYYY-MM-DD
  notes              TEXT NOT NULL DEFAULT '',
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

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

-- Marketplace listings you are watching, planning to buy, bought, or passed on.
-- Components use the same item types as inventory (see src/itemTypes.ts) so they can be matched later.
CREATE TABLE IF NOT EXISTS listings (
  id             INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  link           TEXT NOT NULL DEFAULT '',
  source         TEXT NOT NULL DEFAULT '',   -- facebook-marketplace, offerup, ebay, craigslist...
  seller         TEXT NOT NULL DEFAULT '',
  place          TEXT NOT NULL DEFAULT '',   -- town / area as listed
  distance_miles REAL CHECK (distance_miles IS NULL OR distance_miles >= 0),
  ask_cents      INTEGER CHECK (ask_cents IS NULL OR ask_cents >= 0),
  listed_date    TEXT,                        -- YYYY-MM-DD, when the seller posted it
  viewed_date    TEXT,                        -- YYYY-MM-DD, when you looked
  status         TEXT NOT NULL DEFAULT 'watching'
                 CHECK (status IN ('watching','planning','bought','passed')),
  notes          TEXT NOT NULL DEFAULT '',
  purchase_id    INTEGER REFERENCES purchases(id),  -- set when converted to a purchase
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);

CREATE TABLE IF NOT EXISTS listing_items (
  id              INTEGER PRIMARY KEY,
  listing_id      INTEGER NOT NULL REFERENCES listings(id),
  description     TEXT NOT NULL,
  details         TEXT NOT NULL DEFAULT '',
  kind            TEXT NOT NULL DEFAULT 'other',
  manufacturer    TEXT NOT NULL DEFAULT '',
  model           TEXT NOT NULL DEFAULT '',
  specs           TEXT NOT NULL DEFAULT '{}',
  condition       TEXT NOT NULL DEFAULT '',
  quantity        INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  est_value_cents INTEGER CHECK (est_value_cents IS NULL OR est_value_cents >= 0)  -- per unit, hand-typed
);
CREATE INDEX IF NOT EXISTS idx_listing_items_listing ON listing_items(listing_id);
CREATE INDEX IF NOT EXISTS idx_listing_items_kind ON listing_items(kind);

-- Price comps: one observed price for a component (a listing seen somewhere, a sold price...).
-- Typed like inventory items so a price check can match on type, manufacturer, model and specs.
CREATE TABLE IF NOT EXISTS comps (
  id             INTEGER PRIMARY KEY,
  kind           TEXT NOT NULL DEFAULT 'other',      -- see src/itemTypes.ts
  manufacturer   TEXT NOT NULL DEFAULT '',
  model          TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',           -- title as listed
  specs          TEXT NOT NULL DEFAULT '{}',         -- JSON, validated against the kind's fields
  condition      TEXT NOT NULL DEFAULT '',
  price_cents    INTEGER NOT NULL CHECK (price_cents >= 0),  -- total as listed
  quantity       INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0), -- units that price covers (2x16GB kit = 2)
  price_type     TEXT NOT NULL DEFAULT 'sold' CHECK (price_type IN ('sold','asking')),
  source         TEXT NOT NULL DEFAULT '',           -- ebay, facebook-marketplace, offerup...
  url            TEXT NOT NULL DEFAULT '',
  retrieved_date TEXT NOT NULL,                      -- YYYY-MM-DD, when you saw/retrieved it
  notes          TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comps_kind ON comps(kind);
CREATE INDEX IF NOT EXISTS idx_comps_date ON comps(retrieved_date);

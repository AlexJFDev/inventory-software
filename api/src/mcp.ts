/**
 * MCP (Model Context Protocol) front end. A second way into the same service layer the HTTP routes use,
 * so validation, cost-basis allocation and every other rule live in exactly one place.
 *
 * Transport: "streamable HTTP", stateless. Clients POST one JSON-RPC message (or a batch) to /mcp and get
 * a JSON reply. There are no sessions and no server-initiated streams, so GET/DELETE on /mcp are 405.
 * Auth and body limits are the HTTP server's (same bearer token); this file only speaks JSON-RPC.
 */
import type { DB } from './db/index.ts';
import { AppError, badRequest } from './errors.ts';
import { ITEM_TYPES, KINDS } from './itemTypes.ts';
import * as items from './services/items.ts';
import * as purchases from './services/purchases.ts';
import * as sales from './services/sales.ts';
import * as builds from './services/builds.ts';
import * as listings from './services/listings.ts';
import * as comps from './services/comps.ts';
import { summary } from './services/summary.ts';
import { BUILD_STATUSES } from './services/builds.ts';
import { LISTING_STATUSES } from './services/listings.ts';
import { STATUSES } from './services/items.ts';
import { PRICE_TYPES } from './services/comps.ts';

export const SERVER_INFO = { name: 'inventory', version: '0.1.0' };
export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Inventory, purchases, sales, marketplace listings and price comps for a used-computer-parts resale business.
- Money is always integer cents (a $12.50 price is 1250). Dates are YYYY-MM-DD.
- Every part has a kind (${KINDS.join(', ')}). Each kind has its own typed "specs" fields: call get_item_types before writing specs, since unknown keys and bad values are rejected.
- A build is a machine being assembled. Its parts are inventory items: add them with create_build / update_build (item_ids), and they become 'in-build'. A build's cost is the cost basis of its parts. To sell a finished build, record a sale (create_sale) of its parts.
- A purchase's paid amount is split across its items automatically to give each a cost basis. Sale earnings and profit are derived, never stored.
- To price something: add observed prices with create_comp / create_comps, then ask price_check, going broad (just q: "rtx 4060 ti") or narrow (kind + specs + manufacturer + days).
- Deleting is permanent. Confirm with the user before any delete_* call.`;

type Obj = Record<string, unknown>;
type Json = Record<string, unknown>;

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
  run: (db: DB, args: Obj) => unknown;
}

// ---- JSON Schema fragments (kinds and statuses come from the code, so they cannot drift) ----

const str = (description: string): Json => ({ type: 'string', description });
const int = (description: string, minimum = 0): Json => ({ type: 'integer', minimum, description });
const cents = (description: string): Json => int(`${description} (integer cents)`);
const nullable = (s: Json): Json => ({ ...s, type: [s.type as string, 'null'] });
const date = (description: string): Json => ({ type: 'string', format: 'date', description: `${description} (YYYY-MM-DD)` });
const kind: Json = { type: 'string', enum: KINDS, description: 'Part type' };
const specs: Json = {
  type: 'object',
  description: "Type-specific fields for this kind (see get_item_types), e.g. { vram_gb: 8 }. Unknown keys are rejected.",
  additionalProperties: { type: ['string', 'number', 'boolean'] },
};
const idProp = (what: string): Json => int(`${what} id`, 1);

const partFields: Record<string, Json> = {
  description: str('What it is, as you would title it'),
  details: str('Open-ended notes'),
  kind,
  manufacturer: str('Brand, e.g. Gigabyte'),
  model: str('Model / part number: what comps are matched on'),
  specs,
  condition: str('Condition'),
  quantity: int('Units in this row (default 1)', 1),
  est_value_cents: nullable(cents('Per-unit hand-typed estimate. Only used to split a purchase price across items')),
};
const itemFields: Record<string, Json> = {
  ...partFields,
  purchase_id: idProp('Purchase this item belongs to; omit for a standalone item'),
  serial_number: str('One unit only, so quantity must be 1'),
  status: { type: 'string', enum: [...STATUSES], description: "Lifecycle status. Items in a build are 'in-build'" },
  build_id: nullable(idProp('Build this part is used in; null takes it out of its build')),
  location: str('Where it is physically'),
  cost_basis_cents: cents('Total basis. Only for items with no purchase'),
};
const purchaseFields: Record<string, Json> = {
  date: date('Purchase date'),
  description: str('What was bought'),
  source: str('Where, e.g. Facebook Marketplace'),
  link: str('Listing URL'),
  seller: str('Seller'),
  ask_cents: nullable(cents('Original asking price')),
  paid_cents: cents('Amount actually paid'),
  notes: str('Notes'),
};
const buildFields: Record<string, Json> = {
  name: str('What the machine is, e.g. "Ryzen 5 gaming PC"'),
  status: { type: 'string', enum: [...BUILD_STATUSES], description: 'planning, sourcing, assembling, testing or complete' },
  target_price_cents: nullable(cents('What you hope to sell it for')),
  started_date: nullable(date('When assembly started. Stamped automatically when status reaches assembling')),
  completed_date: nullable(date('When it was finished. Stamped automatically when status becomes complete')),
  notes: str('Notes'),
};
const listingFields: Record<string, Json> = {
  title: str('Listing title'),
  link: str('URL'),
  source: str('Where it was found'),
  seller: str('Seller'),
  place: str('Location'),
  distance_miles: nullable({ type: 'number', description: 'Distance in miles' }),
  ask_cents: nullable(cents('Asking price')),
  listed_date: nullable(date('Date it was posted')),
  viewed_date: nullable(date('Date you looked at it')),
  status: { type: 'string', enum: [...LISTING_STATUSES], description: 'watching, planning, bought or passed' },
  notes: str('Notes'),
};
const listingItemSchema: Json = {
  type: 'object',
  description: 'One component of the listing (what you would be buying)',
  properties: partFields,
};
const saleFields: Record<string, Json> = {
  date: date('Sale date'),
  platform: str('Where it sold'),
  price_cents: cents('Sale price'),
  fees_cents: cents('Platform fees'),
  shipping_cents: cents('Shipping paid by the seller'),
  notes: str('Notes'),
};
const compFields: Record<string, Json> = {
  kind,
  manufacturer: str('Brand'),
  model: str('Model / part number'),
  description: str('Title as listed'),
  specs,
  condition: str('Condition'),
  price_cents: cents('Total price as listed'),
  quantity: int('Units that price covers (a 2x16GB kit is 2)', 1),
  price_type: { type: 'string', enum: [...PRICE_TYPES], description: 'sold or asking' },
  source: str('Where you saw it, e.g. ebay'),
  url: str('URL'),
  retrieved_date: date('When you saw the price. Defaults to today'),
  notes: str('Notes'),
};
const compQueryFields: Record<string, Json> = {
  kind,
  q: str('Whole-word search, e.g. "rtx 4060 ti -oem" (a -word excludes). Matches description, manufacturer, model and spec values; numbers with units become words like 8gb'),
  manufacturer: str('Brand'),
  model: str('Model'),
  specs: {
    type: 'object',
    description: "Needs kind. Keys are that kind's fields. Each value is an exact value, or { min, max } for number fields. Text fields match as contained words.",
    additionalProperties: true,
  },
  condition: str('Condition'),
  price_type: { type: 'string', enum: [...PRICE_TYPES], description: 'Only sold or only asking prices' },
  source: str('Source'),
  days: int('Only comps retrieved within this many days', 1),
  since: date('Only comps retrieved on or after this date (overrides days)'),
  ignore_outliers: { type: 'boolean', description: 'Leave 1.5xIQR outliers out of the statistics' },
  exclude_ids: { type: 'array', items: { type: 'integer' }, description: 'Comp ids to leave out of the statistics' },
};

const obj = (properties: Record<string, Json>, required: string[] = [], extra: Json = {}): Json => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  ...extra,
});

// ---- argument helpers ----

const argsOf = (v: unknown): Obj => {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw badRequest('arguments must be an object');
  return v as Obj;
};
const pid = (a: Obj, key = 'id'): number => {
  const v = a[key];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw badRequest(`${key} must be a positive integer`);
  return v;
};
const optStr = (a: Obj, key: string): string | undefined => {
  const v = a[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw badRequest(`${key} must be a string`);
  return v;
};
const optInt = (a: Obj, key: string): number | undefined => {
  const v = a[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw badRequest(`${key} must be a non-negative integer`);
  return v;
};
const withoutId = (a: Obj): Obj => {
  const { id: _id, ...rest } = a;
  return rest;
};
const deleted = (id: number) => ({ deleted: true, id });

// ---- tools ----

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

const tool = (
  name: string, title: string, description: string, inputSchema: Json,
  annotations: Tool['annotations'], run: Tool['run'],
): Tool => ({ name, title, description, inputSchema, annotations, run });

const withoutKeys = (fields: Record<string, Json>, ...keys: string[]) =>
  Object.fromEntries(Object.entries(fields).filter(([k]) => !keys.includes(k)));

export const TOOLS: Tool[] = [
  // overview
  tool('get_summary', 'Business summary',
    'Totals: money spent, revenue, fees, realized profit, on-hand cost, written-off cost, and item counts by status.',
    obj({}), READ, (db) => summary(db)),
  tool('get_item_types', 'Item types and their fields',
    'The catalog of part kinds and the typed spec fields each one accepts (key, label, type, options, unit). Call this before writing specs on items, listings or comps.',
    obj({}), READ, () => ITEM_TYPES),

  // inventory
  tool('list_items', 'List inventory',
    'List inventory rows, newest first. All filters are optional and combine.',
    obj({
      kind, serial: str('Exact serial number (case-insensitive)'),
      status: { type: 'string', enum: [...STATUSES], description: 'Lifecycle status' },
      purchase_id: idProp('Purchase'), build_id: idProp('Build'), q: str('Text search'),
    }), READ, (db, a) => items.listItems(db, {
      kind: optStr(a, 'kind'), serial: optStr(a, 'serial'), status: optStr(a, 'status'),
      purchase_id: a.purchase_id === undefined ? undefined : pid(a, 'purchase_id'),
      build_id: a.build_id === undefined ? undefined : pid(a, 'build_id'), q: optStr(a, 'q'),
    })),
  tool('get_item', 'Get an inventory item', 'One inventory row with its specs and cost basis.',
    obj({ id: idProp('Item') }, ['id']), READ, (db, a) => items.getItem(db, pid(a))),
  tool('create_item', 'Add an inventory item',
    'Add an item to a purchase (purchase_id) or standalone. Adding to a purchase re-splits that purchase\'s cost basis across its items.',
    obj(itemFields), WRITE, (db, a) => items.createItem(db, a)),
  tool('update_item', 'Update an inventory item', 'Change any fields of an item; omitted fields are unchanged.',
    obj({ id: idProp('Item'), ...itemFields }, ['id']), WRITE, (db, a) => items.updateItem(db, pid(a), withoutId(a))),
  tool('delete_item', 'Delete an inventory item',
    'Permanently delete an item (the rest of its purchase is re-split). Refused if a sale references it. Confirm with the user first.',
    obj({ id: idProp('Item') }, ['id']), DELETE, (db, a) => { const id = pid(a); items.deleteItem(db, id); return deleted(id); }),
  tool('split_item', 'Split units off an item',
    'Split `quantity` units off a multi-unit row into a new row (e.g. to sell 2 of 4 sticks of RAM); quantity must be less than the row\'s. Cost basis is divided proportionally. Returns the new row.',
    obj({ id: idProp('Item'), quantity: int('Units to split off', 1) }, ['id', 'quantity']), WRITE,
    (db, a) => items.splitItem(db, pid(a), (() => { const q = optInt(a, 'quantity'); if (!q || q < 1) throw badRequest('quantity must be >= 1'); return q; })())),

  // builds
  tool('list_builds', 'List builds',
    'Machines being assembled (unfinished first) with part count, cost of parts, which essential parts (cpu, motherboard, memory, storage, psu, case) are still missing, and margin against the target price.',
    obj({ status: { type: 'string', enum: [...BUILD_STATUSES], description: 'Only builds in this status' } }), READ,
    (db, a) => builds.listBuilds(db, { status: optStr(a, 'status') })),
  tool('get_build', 'Get a build', 'One build with its parts (inventory items).',
    obj({ id: idProp('Build') }, ['id']), READ, (db, a) => builds.getBuild(db, pid(a))),
  tool('create_build', 'Start a build',
    'Create a build, optionally with inventory items to use as its parts (item_ids). Those items become in-build. Whole rows only: split_item first to use some units of a row.',
    obj({ ...buildFields, item_ids: { type: 'array', items: { type: 'integer' }, description: 'Inventory items to use as parts' } }, ['name']),
    WRITE, (db, a) => builds.createBuild(db, a)),
  tool('update_build', 'Update a build',
    'Change build fields, add parts (item_ids), or put parts back in stock (remove_item_ids). Omitted fields are unchanged.',
    obj({
      id: idProp('Build'), ...buildFields,
      item_ids: { type: 'array', items: { type: 'integer' }, description: 'Inventory items to add as parts' },
      remove_item_ids: { type: 'array', items: { type: 'integer' }, description: 'Parts to take out of the build (back to held)' },
    }, ['id']), WRITE, (db, a) => builds.updateBuild(db, pid(a), withoutId(a))),
  tool('delete_build', 'Delete a build',
    'Permanently delete a build. Its unsold parts go back to held; sold parts stay sold. Confirm with the user first.',
    obj({ id: idProp('Build') }, ['id']), DELETE, (db, a) => { const id = pid(a); builds.deleteBuild(db, id); return deleted(id); }),

  // purchases
  tool('list_purchases', 'List purchases', 'All purchases with item counts and cost basis sold / unsold / discarded.',
    obj({}), READ, (db) => purchases.listPurchases(db)),
  tool('get_purchase', 'Get a purchase', 'One purchase with all of its items.',
    obj({ id: idProp('Purchase') }, ['id']), READ, (db, a) => purchases.getPurchase(db, pid(a))),
  tool('create_purchase', 'Record a purchase',
    'Record a purchase, optionally with its items in the same call. The paid amount is split across the items to set each one\'s cost basis.',
    obj({ ...purchaseFields, items: { type: 'array', description: 'Items bought', items: obj(withoutKeys(itemFields, 'purchase_id', 'cost_basis_cents')) } },
      ['date', 'description', 'paid_cents']),
    WRITE, (db, a) => purchases.createPurchase(db, a)),
  tool('update_purchase', 'Update a purchase',
    'Change purchase fields (items are managed with the item tools). Changing paid_cents re-splits the basis.',
    obj({ id: idProp('Purchase'), ...purchaseFields }, ['id']), WRITE, (db, a) => purchases.updatePurchase(db, pid(a), withoutId(a))),
  tool('delete_purchase', 'Delete a purchase',
    'Permanently delete a purchase and all of its items. Refused if any item has been sold (delete those sales first). A listing converted into it goes back to planning. Confirm with the user first.',
    obj({ id: idProp('Purchase') }, ['id']), DELETE, (db, a) => { const id = pid(a); purchases.deletePurchase(db, id); return deleted(id); }),

  // sales
  tool('list_sales', 'List sales', 'All sales with earnings, cost basis and profit.',
    obj({}), READ, (db) => sales.listSales(db)),
  tool('get_sale', 'Get a sale', 'One sale with the items sold.',
    obj({ id: idProp('Sale') }, ['id']), READ, (db, a) => sales.getSale(db, pid(a))),
  tool('create_sale', 'Record a sale',
    'Record a sale of one or more inventory items. Earnings = price - fees - shipping; profit = earnings - cost basis of the items.',
    obj({
      ...saleFields,
      items: {
        type: 'array', description: 'What was sold',
        items: obj({ item_id: idProp('Item'), quantity: int('Units sold from that row. Fewer than the row holds splits it, and only the split-off units are sold. Default: the whole row', 1) }, ['item_id']),
      },
    }, ['date', 'price_cents', 'items']), WRITE, (db, a) => sales.createSale(db, a)),
  tool('update_sale', 'Update a sale', 'Change sale fields (the items sold cannot be changed here).',
    obj({ id: idProp('Sale'), ...saleFields }, ['id']), WRITE, (db, a) => sales.updateSale(db, pid(a), withoutId(a))),
  tool('delete_sale', 'Delete a sale',
    'Permanently delete a sale; its items go back to held. Confirm with the user first.',
    obj({ id: idProp('Sale') }, ['id']), DELETE, (db, a) => { const id = pid(a); sales.deleteSale(db, id); return deleted(id); }),

  // marketplace listings
  tool('list_listings', 'Browse marketplace listings', 'Listings, newest viewed first, with estimated total and margin. All filters optional.',
    obj({
      status: { type: 'string', enum: [...LISTING_STATUSES], description: 'Listing status' },
      kind: { ...kind, description: 'Listings with a component of this type' },
      source: str('Source'), max_ask_cents: cents('Maximum asking price'),
      q: str('Searches title, seller, place, notes and component fields'),
    }), READ, (db, a) => listings.listListings(db, {
      status: optStr(a, 'status'), kind: optStr(a, 'kind'), source: optStr(a, 'source'), q: optStr(a, 'q'),
      max_ask_cents: optInt(a, 'max_ask_cents'),
    })),
  tool('get_listing', 'Get a listing', 'One listing with its components.',
    obj({ id: idProp('Listing') }, ['id']), READ, (db, a) => listings.getListing(db, pid(a))),
  tool('create_listing', 'Log a marketplace listing',
    'Log a listing, optionally with its typed components so it can be filtered by part type and valued.',
    obj({ ...listingFields, items: { type: 'array', description: 'Components', items: listingItemSchema } }, ['title']),
    WRITE, (db, a) => listings.createListing(db, a)),
  tool('update_listing', 'Update a listing',
    'Change listing fields. If `items` is given it replaces all components. Status cannot be set to bought here (use convert_listing_to_purchase), and a bought listing cannot be reopened or have components changed.',
    obj({ id: idProp('Listing'), ...listingFields, items: { type: 'array', description: 'Replaces all components', items: listingItemSchema } }, ['id']),
    WRITE, (db, a) => listings.updateListing(db, pid(a), withoutId(a))),
  tool('delete_listing', 'Delete a listing', 'Permanently delete a listing. Confirm with the user first.',
    obj({ id: idProp('Listing') }, ['id']), DELETE, (db, a) => { const id = pid(a); listings.deleteListing(db, id); return deleted(id); }),
  tool('convert_listing_to_purchase', 'Mark a listing bought',
    'Turn a listing into a purchase: its components become inventory items under the new purchase and the listing is marked bought.',
    obj({ id: idProp('Listing'), date: date('Purchase date'), paid_cents: cents('Amount paid'), notes: str('Notes') }, ['id', 'date', 'paid_cents']),
    WRITE, (db, a) => listings.convertToPurchase(db, pid(a), withoutId(a))),

  // price comps
  tool('price_check', 'Price check',
    'Expected price for a part from recorded comps: mean, median, quartiles, range, spread, outliers, a 30-day trend, a sold/asking split, the comps included, and "facets" showing how to narrow. Go broad (q only) or narrow (kind + specs + manufacturer + days). Per-unit prices.',
    obj(compQueryFields), READ, (db, a) => comps.priceCheck(db, a)),
  tool('get_comp', 'Get a comp', 'One recorded price observation.',
    obj({ id: idProp('Comp') }, ['id']), READ, (db, a) => comps.getComp(db, pid(a))),
  tool('create_comp', 'Add a price comp',
    'Record one observed price. Needs price_cents and at least one of description, manufacturer or model.',
    obj(compFields, ['price_cents']), WRITE, (db, a) => comps.createComp(db, a)),
  tool('create_comps', 'Add many price comps',
    'Record 1 to 500 observed prices in one call. All-or-nothing: if any is invalid none are saved.',
    obj({ comps: { type: 'array', minItems: 1, maxItems: 500, items: obj(compFields, ['price_cents']) } }, ['comps']),
    WRITE, (db, a) => comps.createComps(db, { comps: a.comps })),
  tool('update_comp', 'Update a comp', 'Change fields of a recorded price.',
    obj({ id: idProp('Comp'), ...compFields }, ['id']), WRITE, (db, a) => comps.updateComp(db, pid(a), withoutId(a))),
  tool('delete_comp', 'Delete a comp', 'Permanently delete a recorded price. Confirm with the user first.',
    obj({ id: idProp('Comp') }, ['id']), DELETE, (db, a) => { const id = pid(a); comps.deleteComp(db, id); return deleted(id); }),
];

const byName = new Map(TOOLS.map((t) => [t.name, t]));

// ---- JSON-RPC ----

interface Rpc { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
type Reply = { jsonrpc: '2.0'; id: unknown; result?: unknown; error?: { code: number; message: string } };

const ok = (id: unknown, result: unknown): Reply => ({ jsonrpc: '2.0', id, result });
const fail = (id: unknown, code: number, message: string): Reply => ({ jsonrpc: '2.0', id, error: { code, message } });

function callTool(db: DB, params: unknown) {
  const p = argsOf(params);
  const t = typeof p.name === 'string' ? byName.get(p.name) : undefined;
  if (!t) return { error: { code: -32602, message: `unknown tool: ${String(p.name)}` } };
  try {
    const data = t.run(db, argsOf(p.arguments));
    return { result: { content: [{ type: 'text', text: JSON.stringify(data ?? null) }] } };
  } catch (e) {
    // Domain errors go back to the model as tool errors so it can correct itself and retry.
    if (e instanceof AppError) {
      return { result: { isError: true, content: [{ type: 'text', text: `${e.code}: ${e.message}` }] } };
    }
    console.error(e);
    return { result: { isError: true, content: [{ type: 'text', text: 'internal: unexpected error' }] } };
  }
}

/** Handle one JSON-RPC message. Returns null for notifications (no reply is sent). */
export function handleMessage(db: DB, msg: unknown): Reply | null {
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return fail(null, -32600, 'invalid request');
  const m = msg as Rpc;
  const hasId = m.id !== undefined && m.id !== null;
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return hasId ? fail(m.id, -32600, 'invalid request') : null;
  if (!hasId) return null; // notifications (notifications/initialized, cancelled, ...) need no reply

  switch (m.method) {
    case 'initialize': {
      const asked = argsOf(m.params).protocolVersion;
      const version = typeof asked === 'string' && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return ok(m.id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok(m.id, {});
    case 'tools/list':
      return ok(m.id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
          name, title, description, inputSchema, annotations: { title, ...annotations },
        })),
      });
    case 'tools/call': {
      const r = callTool(db, m.params);
      return 'error' in r && r.error ? fail(m.id, r.error.code, r.error.message) : ok(m.id, r.result);
    }
    default:
      return fail(m.id, -32601, `method not found: ${m.method}`);
  }
}

/** Handle a parsed POST body: one message or a batch. Returns undefined when nothing should be sent back. */
export function handleBody(db: DB, body: unknown): Reply | Reply[] | undefined {
  if (Array.isArray(body)) {
    if (body.length === 0) return fail(null, -32600, 'empty batch');
    const replies = body.map((m) => handleMessage(db, m)).filter((r): r is Reply => r !== null);
    return replies.length ? replies : undefined;
  }
  return handleMessage(db, body) ?? undefined;
}

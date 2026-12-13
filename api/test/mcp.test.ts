import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/db/index.ts';
import { createApp } from '../src/http/server.ts';
import { hashToken } from '../src/http/auth.ts';
import { TOOLS } from '../src/mcp.ts';
import { KINDS } from '../src/itemTypes.ts';

const TOKEN = 'test-token-123';
const ORIGIN = 'https://example.github.io';
let server: Server;
let base: string;
let n = 0;

before(async () => {
  server = createApp(openDb(':memory:'), { tokenHash: hashToken(TOKEN), allowedOrigins: [ORIGIN] });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const post = (body: unknown, headers: Record<string, string> = {}, auth = true) =>
  fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(auth ? { Authorization: `Bearer ${TOKEN}` } : {}), ...headers },
    body: JSON.stringify(body),
  });
const rpc = async (method: string, params?: unknown) => (await post({ jsonrpc: '2.0', id: ++n, method, params })).json() as Promise<any>;
const call = async (name: string, args: unknown = {}) => {
  const r = await rpc('tools/call', { name, arguments: args });
  assert.ok(r.result, JSON.stringify(r));
  const text: string = r.result.content[0].text;
  return r.result.isError ? { isError: true, data: text } : { isError: false, data: JSON.parse(text) };
};

test('requires the bearer token and a permitted origin', async () => {
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, false)).status, 401);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: ORIGIN })).status, 200);
  const get = await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
});

test('initialize negotiates a version and advertises tools', async () => {
  const r = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(r.result.protocolVersion, '2025-03-26');
  assert.deepEqual(Object.keys(r.result.capabilities), ['tools']);
  assert.match(r.result.instructions, /integer cents/);
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
});

test('notifications get 202 and no body; batches and bad input are handled', async () => {
  const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(note.status, 202);
  assert.equal(await note.text(), '');
  const batch = await (await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }])).json() as any[];
  assert.equal(batch.length, 1);
  const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: '{nope' });
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as any).error.code, -32700);
  assert.equal((await rpc('nope/nothing')).error.code, -32601);
  assert.equal((await rpc('tools/call', { name: 'nope' })).error.code, -32602);
});

test('tools/list covers every operation the HTTP API has', async () => {
  const r = await rpc('tools/list');
  const names: string[] = r.result.tools.map((t: any) => t.name);
  assert.equal(new Set(names).size, names.length);
  const expected = [
    'get_summary', 'get_item_types',
    ...['item', 'purchase', 'sale', 'listing', 'comp', 'build'].flatMap((x) => [`get_${x}`, `create_${x}`, `update_${x}`, `delete_${x}`]),
    'list_items', 'list_builds', 'list_purchases', 'list_sales', 'list_listings',
    'split_item', 'convert_listing_to_purchase', 'create_comps', 'price_check',
  ];
  assert.deepEqual(expected.filter((x) => !names.includes(x)), []);
  for (const t of r.result.tools) {
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.ok(t.description.length > 20, t.name);
    assert.equal(typeof t.annotations.readOnlyHint, 'boolean', t.name);
  }
  // deletes are flagged destructive, reads read-only
  assert.equal(r.result.tools.find((t: any) => t.name === 'delete_sale').annotations.destructiveHint, true);
  assert.equal(r.result.tools.find((t: any) => t.name === 'price_check').annotations.readOnlyHint, true);
  assert.equal(TOOLS.length, names.length);
});

test('kind enums come from the item-type catalog', () => {
  const create = TOOLS.find((t) => t.name === 'create_comp')!;
  assert.deepEqual((create.inputSchema.properties as any).kind.enum, KINDS);
});

test('builds through tools: create with parts, update, delete', async () => {
  const item = (await call('create_item', { description: 'B450 board', kind: 'motherboard' })).data;
  const b = (await call('create_build', { name: 'Test PC', item_ids: [item.id] })).data;
  assert.equal(b.parts[0].status, 'in-build');
  assert.equal((await call('update_build', { id: b.id, status: 'assembling' })).data.status, 'assembling');
  assert.equal((await call('list_items', { build_id: b.id })).data.length, 1);
  assert.equal((await call('list_builds', { status: 'planning' })).data.length, 0);
  assert.equal((await call('delete_build', { id: b.id })).data.deleted, true);
  assert.equal((await call('get_item', { id: item.id })).data.status, 'held');
  assert.equal((await call('get_build', { id: b.id })).isError, true);
});

test('purchase -> sale -> summary through tools, with the same rules as HTTP', async () => {
  const p = await call('create_purchase', {
    date: '2026-12-01', description: 'bundle', paid_cents: 15000,
    items: [
      { description: 'RTX 3060', kind: 'gpu', manufacturer: 'Gigabyte', specs: { vram_gb: 12 }, est_value_cents: 20000 },
      { description: 'Ryzen 5 3600', kind: 'cpu', est_value_cents: 10000 },
    ],
  });
  assert.equal(p.isError, false);
  assert.equal(p.data.items.reduce((s: number, i: any) => s + i.cost_basis_cents, 0), 15000);
  const gpu = p.data.items.find((i: any) => i.kind === 'gpu');

  const sale = await call('create_sale', { date: '2026-12-05', price_cents: 20000, fees_cents: 2000, items: [{ item_id: gpu.id }] });
  assert.equal(sale.data.earnings_cents, 18000);
  assert.equal(sale.data.profit_cents, 18000 - gpu.cost_basis_cents);
  assert.equal((await call('get_summary')).data.revenue_cents, 20000);

  assert.equal((await call('list_items', { status: 'sold' })).data.length, 1);
  assert.equal((await call('delete_item', { id: gpu.id })).isError, true); // part of a sale
});

test('domain errors come back as tool errors the model can read', async () => {
  const bad = await call('create_comp', { price_cents: 100 });
  assert.equal(bad.isError, true);
  const missing = await call('get_item', { id: 99999 });
  assert.equal(missing.isError, true);
  assert.match(String(missing.data), /not_found/);
  const badId = await call('get_item', { id: 'x' });
  assert.equal(badId.isError, true);
  const badSpecs = await call('create_item', { description: 'x', kind: 'gpu', specs: { bogus: 1 } });
  assert.equal(badSpecs.isError, true);
});

test('comps: add in bulk, then price check', async () => {
  const rows = [5000, 5500, 6000, 6500].map((price_cents, i) => ({
    kind: 'gpu', manufacturer: 'Gigabyte', model: 'RTX 4060 Ti', description: 'Gigabyte RTX 4060 Ti 8GB',
    specs: { vram_gb: 8 }, price_cents, price_type: 'sold', source: 'ebay', retrieved_date: `2026-12-0${i + 1}`,
  }));
  const made = await call('create_comps', { comps: rows });
  assert.equal(made.data.length, 4);
  const pc = await call('price_check', { q: 'rtx 4060 ti' });
  assert.equal(pc.data.stats.n, 4);
  assert.equal(pc.data.stats.mean_cents, 5750);
  assert.equal((await call('price_check', { kind: 'gpu', specs: { vram_gb: 8 }, manufacturer: 'gigabyte' })).data.stats.n, 4);
  const id = made.data[0].id;
  assert.equal((await call('delete_comp', { id })).data.deleted, true);
  assert.equal((await call('get_comp', { id })).isError, true);
});

test('listings: log, filter by type, convert to a purchase', async () => {
  const l = await call('create_listing', {
    title: 'Ryzen 7 3700X', ask_cents: 8000, items: [{ kind: 'cpu', model: '3700X', est_value_cents: 10000 }],
  });
  assert.equal(l.data.margin_cents, 2000);
  assert.equal((await call('list_listings', { kind: 'cpu' })).data.length, 1);
  assert.equal((await call('list_listings', { kind: 'gpu' })).data.length, 0);
  const conv = await call('convert_listing_to_purchase', { id: l.data.id, date: '2026-12-10', paid_cents: 7500 });
  assert.equal(conv.data.listing.status, 'bought');
  assert.equal(conv.data.purchase.items.length, 1);
  assert.equal((await call('convert_listing_to_purchase', { id: l.data.id, date: '2026-12-10', paid_cents: 1 })).isError, true);
});

test('split an item and delete a purchase', async () => {
  const p = await call('create_purchase', { date: '2026-12-02', description: 'ram', paid_cents: 4000, items: [{ description: '8GB DDR4', kind: 'memory', quantity: 4 }] });
  const row = p.data.items[0];
  const split = await call('split_item', { id: row.id, quantity: 1 });
  assert.equal(split.data.quantity, 1);
  assert.equal((await call('split_item', { id: row.id, quantity: 99 })).isError, true);
  assert.equal((await call('delete_purchase', { id: p.data.id })).data.deleted, true);
  assert.equal((await call('get_purchase', { id: p.data.id })).isError, true);
});

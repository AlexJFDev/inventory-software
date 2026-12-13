import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/db/index.ts';
import { createApp } from '../src/http/server.ts';
import { hashToken } from '../src/http/auth.ts';

const TOKEN = 'test-token-123';
const ORIGIN = 'https://example.github.io';
let server: Server;
let base: string;

before(async () => {
  server = createApp(openDb(':memory:'), { tokenHash: hashToken(TOKEN), allowedOrigins: [ORIGIN] });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const call = (path: string, init: RequestInit & { auth?: boolean } = {}) => {
  const { auth = true, ...rest } = init;
  return fetch(base + path, {
    ...rest,
    headers: { ...(auth ? { Authorization: `Bearer ${TOKEN}` } : {}), 'Content-Type': 'application/json', ...(rest.headers ?? {}) },
  });
};

test('healthz is open and minimal', async () => {
  const r = await call('/healthz', { auth: false });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});

test('401 without or with a wrong token', async () => {
  assert.equal((await call('/items', { auth: false })).status, 401);
  assert.equal((await call('/items', { auth: false, headers: { Authorization: 'Bearer nope' } })).status, 401);
});

test('CORS preflight allows only the configured origin', async () => {
  const ok = await call('/items', { method: 'OPTIONS', auth: false, headers: { Origin: ORIGIN } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  const bad = await call('/items', { method: 'OPTIONS', auth: false, headers: { Origin: 'https://evil.example' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});

test('purchase -> sale -> summary over HTTP', async () => {
  const p = await call('/purchases', { method: 'POST', body: JSON.stringify({
    date: '2026-11-24', description: 'bundle', paid_cents: 15000,
    items: [{ description: 'board', est_value_cents: 12700 }, { description: 'cpu', est_value_cents: 6720 }],
  }) });
  assert.equal(p.status, 201);
  const purchase = await p.json() as { id: number; items: { id: number; cost_basis_cents: number }[] };
  assert.equal(purchase.items.reduce((a, i) => a + i.cost_basis_cents, 0), 15000);
  const s = await call('/sales', { method: 'POST', body: JSON.stringify({
    date: '2026-12-01', platform: 'ebay', price_cents: 20000, fees_cents: 2600, items: [{ item_id: purchase.items[0].id }],
  }) });
  assert.equal(s.status, 201);
  const sum = await (await call('/summary')).json() as { revenue_cents: number };
  assert.equal(sum.revenue_cents, 20000);
  assert.equal((await call(`/items/${purchase.items[0].id}`, { method: 'DELETE' })).status, 409);
});

test('builds over HTTP', async () => {
  const item = await (await call('/items', { method: 'POST', body: JSON.stringify({ description: 'Case', kind: 'case' }) })).json() as any;
  const created = await call('/builds', { method: 'POST', body: JSON.stringify({ name: 'HTTP PC', item_ids: [item.id] }) });
  assert.equal(created.status, 201);
  const b = await created.json() as any;
  assert.equal(b.parts.length, 1);
  assert.equal(((await (await call(`/items?build_id=${b.id}`)).json()) as any[]).length, 1);
  assert.equal((await call(`/builds/${b.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'testing' }) })).status, 200);
  assert.equal((await call('/builds?status=bogus')).status, 400);
  assert.equal((await call(`/builds/${b.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await call(`/builds/${b.id}`)).status, 404);
});

test('bad input is 4xx with JSON errors, never a hang', async () => {
  assert.equal((await call('/purchases', { method: 'POST', body: '{not json' })).status, 400);
  assert.equal((await call('/purchases', { method: 'POST', body: '{}' })).status, 400);
  assert.equal((await call('/purchases', { method: 'POST' })).status, 400);
  assert.equal((await call('/items/abc')).status, 404);
  assert.equal((await call('/items/99999')).status, 404);
  assert.equal((await call('/nope')).status, 404);
  assert.equal((await call('/summary', { method: 'POST', body: '{}' })).status, 405);
  const big = await call('/purchases', { method: 'POST', body: JSON.stringify({ notes: 'x'.repeat(1_100_000) }) });
  assert.equal(big.status, 413);
});

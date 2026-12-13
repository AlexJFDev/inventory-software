import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DB } from '../db/index.ts';
import { AppError, badRequest, notFound } from '../errors.ts';
import { bearer, tokenMatches } from './auth.ts';
import { asObject, int } from '../validate.ts';
import * as items from '../services/items.ts';
import * as purchases from '../services/purchases.ts';
import * as sales from '../services/sales.ts';
import { summary } from '../services/summary.ts';
import { ITEM_TYPES } from '../itemTypes.ts';
import * as builds from '../services/builds.ts';
import * as listings from '../services/listings.ts';
import * as comps from '../services/comps.ts';
import { handleBody } from '../mcp.ts';

export interface Config {
  tokenHash: string; // sha256 hex of the API token
  allowedOrigins: string[]; // exact origins, e.g. https://alexjfdev.github.io
}

const MAX_BODY = 1_000_000;

interface Ctx {
  db: DB;
  params: string[];
  query: URLSearchParams;
  body: () => unknown;
}
type Handler = (c: Ctx) => { status?: number; data?: unknown };

const id = (s: string): number => {
  if (!/^\d{1,12}$/.test(s)) throw badRequest('id must be a positive integer');
  return Number(s);
};

const routes: { method: string; re: RegExp; fn: Handler }[] = [];
const route = (method: string, path: string, fn: Handler) =>
  routes.push({ method, re: new RegExp(`^${path.replace(/:id/g, '(\\d+)')}$`), fn });

route('GET', '/summary', ({ db }) => ({ data: summary(db) }));

route('GET', '/item-types', () => ({ data: ITEM_TYPES }));

route('GET', '/items', ({ db, query }) => {
  const pid = query.get('purchase_id');
  const bid = query.get('build_id');
  return { data: items.listItems(db, {
    status: query.get('status') ?? undefined,
    purchase_id: pid === null ? undefined : id(pid),
    build_id: bid === null ? undefined : id(bid),
    q: query.get('q') ?? undefined,
    kind: query.get('kind') ?? undefined,
    serial: query.get('serial') ?? undefined,
  }) };
});
route('POST', '/items', ({ db, body }) => ({ status: 201, data: items.createItem(db, body()) }));
route('GET', '/items/:id', ({ db, params }) => ({ data: items.getItem(db, id(params[0])) }));
route('PATCH', '/items/:id', ({ db, params, body }) => ({ data: items.updateItem(db, id(params[0]), body()) }));
route('DELETE', '/items/:id', ({ db, params }) => { items.deleteItem(db, id(params[0])); return { status: 204 }; });
route('POST', '/items/:id/split', ({ db, params, body }) => ({
  status: 201,
  data: items.splitItem(db, id(params[0]), int(asObject(body()), 'quantity', { required: true, min: 1 })!),
}));

route('GET', '/purchases', ({ db }) => ({ data: purchases.listPurchases(db) }));
route('POST', '/purchases', ({ db, body }) => ({ status: 201, data: purchases.createPurchase(db, body()) }));
route('GET', '/purchases/:id', ({ db, params }) => ({ data: purchases.getPurchase(db, id(params[0])) }));
route('PATCH', '/purchases/:id', ({ db, params, body }) => ({ data: purchases.updatePurchase(db, id(params[0]), body()) }));
route('DELETE', '/purchases/:id', ({ db, params }) => { purchases.deletePurchase(db, id(params[0])); return { status: 204 }; });

route('GET', '/builds', ({ db, query }) => ({ data: builds.listBuilds(db, { status: query.get('status') ?? undefined }) }));
route('POST', '/builds', ({ db, body }) => ({ status: 201, data: builds.createBuild(db, body()) }));
route('GET', '/builds/:id', ({ db, params }) => ({ data: builds.getBuild(db, id(params[0])) }));
route('PATCH', '/builds/:id', ({ db, params, body }) => ({ data: builds.updateBuild(db, id(params[0]), body()) }));
route('DELETE', '/builds/:id', ({ db, params }) => { builds.deleteBuild(db, id(params[0])); return { status: 204 }; });

route('GET', '/listings', ({ db, query }) => {
  const max = query.get('max_ask_cents');
  return { data: listings.listListings(db, {
    status: query.get('status') ?? undefined, kind: query.get('kind') ?? undefined,
    source: query.get('source') ?? undefined, q: query.get('q') ?? undefined,
    max_ask_cents: max === null ? undefined : id(max),
  }) };
});
route('POST', '/listings', ({ db, body }) => ({ status: 201, data: listings.createListing(db, body()) }));
route('GET', '/listings/:id', ({ db, params }) => ({ data: listings.getListing(db, id(params[0])) }));
route('PATCH', '/listings/:id', ({ db, params, body }) => ({ data: listings.updateListing(db, id(params[0]), body()) }));
route('DELETE', '/listings/:id', ({ db, params }) => { listings.deleteListing(db, id(params[0])); return { status: 204 }; });
route('POST', '/listings/:id/purchase', ({ db, params, body }) => ({ status: 201, data: listings.convertToPurchase(db, id(params[0]), body()) }));

route('POST', '/comps', ({ db, body }) => ({ status: 201, data: comps.createComp(db, body()) }));
route('POST', '/comps/batch', ({ db, body }) => ({ status: 201, data: comps.createComps(db, body()) }));
route('POST', '/comps/estimate', ({ db, body }) => ({ data: comps.priceCheck(db, body()) }));
route('GET', '/comps/:id', ({ db, params }) => ({ data: comps.getComp(db, id(params[0])) }));
route('PATCH', '/comps/:id', ({ db, params, body }) => ({ data: comps.updateComp(db, id(params[0]), body()) }));
route('DELETE', '/comps/:id', ({ db, params }) => { comps.deleteComp(db, id(params[0])); return { status: 204 }; });

route('GET', '/sales', ({ db }) => ({ data: sales.listSales(db) }));
route('POST', '/sales', ({ db, body }) => ({ status: 201, data: sales.createSale(db, body()) }));
route('GET', '/sales/:id', ({ db, params }) => ({ data: sales.getSale(db, id(params[0])) }));
route('PATCH', '/sales/:id', ({ db, params, body }) => ({ data: sales.updateSale(db, id(params[0]), body()) }));
route('DELETE', '/sales/:id', ({ db, params }) => { sales.deleteSale(db, id(params[0])); return { status: 204 }; });

function send(res: ServerResponse, status: number, data?: unknown, headers: Record<string, string> = {}) {
  if (status === 204 || data === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new AppError(413, 'too_large', 'request body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export function createApp(db: DB, cfg: Config): Server {
  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    const cors: Record<string, string> = { Vary: 'Origin' };
    if (origin && cfg.allowedOrigins.includes(origin)) {
      cors['Access-Control-Allow-Origin'] = origin;
      cors['Access-Control-Allow-Methods'] = 'GET,POST,PATCH,DELETE,OPTIONS';
      cors['Access-Control-Allow-Headers'] = 'Authorization,Content-Type';
      cors['Access-Control-Max-Age'] = '600';
    }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const method = req.method ?? 'GET';

      if (method === 'OPTIONS') return send(res, 204, undefined, cors);
      if (method === 'GET' && path === '/healthz') return send(res, 200, { ok: true }, cors);

      const token = bearer(req.headers.authorization);
      if (!token || !tokenMatches(token, cfg.tokenHash)) {
        return send(res, 401, { error: { code: 'unauthorized', message: 'missing or invalid token' } },
          { ...cors, 'WWW-Authenticate': 'Bearer' });
      }

      if (path === '/mcp') {
        // MCP over streamable HTTP, stateless: POST one JSON-RPC message, get JSON back.
        // Browsers must not reach it from an origin we don't allow (DNS-rebinding guard from the MCP spec);
        // non-browser clients send no Origin header.
        if (origin && !cfg.allowedOrigins.includes(origin)) throw new AppError(403, 'forbidden', 'origin not allowed');
        if (method !== 'POST') return send(res, 405, { error: { code: 'method_not_allowed', message: 'POST JSON-RPC messages to /mcp' } }, { ...cors, Allow: 'POST' });
        let msg: unknown;
        try { msg = JSON.parse((await readBody(req)).toString('utf8')); }
        catch (e) {
          if (e instanceof AppError) throw e;
          return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }, cors);
        }
        const reply = handleBody(db, msg);
        return reply === undefined ? send(res, 202, undefined, cors) : send(res, 200, reply, cors);
      }

      let matchedPath = false;
      for (const r of routes) {
        const m = r.re.exec(path);
        if (!m) continue;
        matchedPath = true;
        if (r.method !== method) continue;
        const raw = method === 'GET' || method === 'DELETE' ? Buffer.alloc(0) : await readBody(req);
        const body = () => {
          if (raw.length === 0) throw badRequest('request body is required');
          try { return JSON.parse(raw.toString('utf8')); } catch { throw badRequest('body is not valid JSON'); }
        };
        const out = r.fn({ db, params: m.slice(1), query: url.searchParams, body });
        return send(res, out.status ?? 200, out.data, cors);
      }
      if (matchedPath) throw new AppError(405, 'method_not_allowed', `${method} not allowed on ${path}`);
      throw notFound('route', path);
    } catch (e) {
      if (e instanceof AppError) return send(res, e.status, { error: { code: e.code, message: e.message } }, cors);
      console.error(e);
      return send(res, 500, { error: { code: 'internal', message: 'internal error' } }, cors);
    }
  });
}

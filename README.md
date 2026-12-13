# Inventory Software

Personal software for keeping track of inventory, builds, purchases, sales, marketplace listings, and average prices for a small computer-part flipping business. It replaces a pair of Google Sheets.

- **Inventory** with typed parts (CPU, GPU, memory, ...), each kind with its own fields, serial numbers, and an open-ended notes field.
- **Builds**: machines you are assembling. Pick parts from stock (they become `in-build`), track the build from planning to complete, see what essentials it still needs, its cost, and its margin against a target price. Sell a finished build by recording a sale of its parts.
- **Purchases** that split what you paid across the items you got, so every item has a cost basis.
- **Sales** with fees and shipping, and profit worked out from the cost basis.
- **Marketplace** listings you are watching, planning to buy, or passed on, filterable by part type and valued from their components.
- **Prices**: record prices you see (sold or asking), then ask for the expected price of a part, as broad ("RTX 4060 Ti") or as narrow (8 GB, Gigabyte, last 30 days) as you like.
- **Dashboard** with money spent, revenue, profit, and what is still on hand.

## How it fits together

```text
openapi.yaml   the only thing api/ and web/ share
api/           Node + TypeScript + SQLite; runs on a server
web/           Vue 3 static site; runs on GitHub Pages
```

The two halves are deliberately not stuck together. `web/` never imports from `api/`: its API types are generated from `openapi.yaml`. The frontend only needs the API's URL, so either side can be moved or replaced on its own.

## Frontend

A Vue 3 + TypeScript + Vite + Pinia app, served as a static site from GitHub Pages. When opened it shows a plain login screen for a security token. Logging in persists between sessions (the token is kept in the browser's localStorage, and a 401 from the API sends you back to the login screen).

Pages: dashboard, inventory, builds, purchases, marketplace, prices, sales. Forms for each kind of part are built from the API's item-type catalog.

The API address comes from `VITE_API_URL` at build time and can be overridden at runtime on the login screen. The site uses hash routing and a relative base, so it works under any Pages path.

## Backend

Plain Node (no runtime dependencies) over SQLite, using Node's built-in TypeScript support, `node:sqlite`, and `node:http`. It needs a recent Node (24 or newer; developed on 26).

- **Money** is integer cents everywhere. Ids are generated integers.
- **Cost basis**: a purchase's paid amount is split across its items in proportion to their estimated value (by quantity if none have an estimate), rounded so the pieces add up exactly to what was paid.
- **Builds**: a build owns inventory items through `items.build_id`; a part in a build is `in-build`, and putting it back to `held`/`listed` takes it out. Deleting a build returns its unsold parts to stock. A build's cost, part count and missing essentials are computed on read.
- **Derived values** (sale earnings, profit, a listing's estimated total and margin) are computed when read and never stored.
- **Item types** are defined in one place, `api/src/itemTypes.ts`. The API validates items, listings and price comps against it and serves it at `GET /item-types`.
- **Price checks** use per-unit prices and report mean, median, quartiles, range, spread, outliers (1.5×IQR), a 30-day trend, a sold/asking split, which comps were included, and how to narrow the search.
- **Auth**: one static token. The server stores only its SHA-256 hash, compares in constant time, and refuses to start without one. CORS is limited to an allowlist of origins, request bodies are capped at 1 MB, and `/healthz` returns only `{"ok":true}`.
- The database is SQLite in WAL mode. Migrations run on start.

The REST API is described in [`openapi.yaml`](openapi.yaml). It also supports MCP (see below).

### MCP

`POST /mcp` speaks the [Model Context Protocol](https://modelcontextprotocol.io) over the same service layer as the REST routes, with the same bearer token. It exposes tools for everything: summary, item types, inventory, purchases, sales, marketplace listings, and price comps (including `price_check`). Tool descriptions carry the conventions (integer cents, `YYYY-MM-DD`, typed specs), and deletes are flagged destructive.

Connect Claude Code (use your own host and token):

```bash
claude mcp add --transport http inventory https://inventory-api.alexjf.dev/mcp --header "Authorization: Bearer <token>"
```

Anything connected with the token can read and change all the data, so treat the token like a password.

## Running it locally

You need Node 24 or newer.

```bash
# API
cd api
npm run gen-token                # prints a token and its hash; keep the token
cp .env.example .env             # then set INVENTORY_TOKEN_HASH to the hash
npm start                        # http://127.0.0.1:8787

# Web (in another terminal)
cd web
npm install
cp .env.example .env             # VITE_API_URL=http://localhost:8787
npm run dev                      # http://localhost:5173
```

Log in with the token from `gen-token`.

### API configuration

Set in `api/.env` or the environment (real environment variables win):

| Variable | Default | Meaning |
| --- | --- | --- |
| `INVENTORY_TOKEN_HASH` | required | SHA-256 hex of the token, from `npm run gen-token` |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated exact origins allowed by CORS (scheme and host, no path) |
| `DB_PATH` | `./inventory.db` | SQLite file |
| `HOST` | `127.0.0.1` | Listen address |
| `PORT` | `8787` | Listen port |

## Development

```bash
cd api && npm test               # API tests (node:test)
cd web && npm run build          # type-check (vue-tsc) and build
cd web && npm run gen-types      # regenerate web/src/api/schema.d.ts after editing openapi.yaml
```

When you change the API, update `openapi.yaml` and regenerate the types. A test keeps the item-kind list in the spec in step with `itemTypes.ts`. To add a part type or field, edit `api/src/itemTypes.ts` (and the `ItemKind` enum in `openapi.yaml` for a new type); the forms, validation and MCP tools follow from it.

## Deployment

- **Frontend**: [`.github/workflows/pages.yml`](.github/workflows/pages.yml) builds `web/` and deploys it to GitHub Pages on every push to `main` that touches the web app. It needs a `VITE_API_URL` variable (the API's `https://` address, no trailing slash) set as a repository variable, or on the `github-pages` environment. In the repo settings, set Pages to deploy from **GitHub Actions**.
- **API**: runs as a systemd service under its own user, listening on `127.0.0.1` only, behind a reverse proxy (Caddy) that provides HTTPS. HTTPS is required because Pages is served over HTTPS and browsers block it from calling a plain `http://` API. `ALLOWED_ORIGINS` must be the Pages origin, for example `https://<user>.github.io`. The token hash lives in a root-only environment file, never in the repo.
- **Updating the API**: [`.github/workflows/deploy-api.yml`](.github/workflows/deploy-api.yml) runs the API tests on every push to `main` that touches `api/`, `openapi.yaml` or `deploy/`, then SSHes to the server and runs [`deploy/deploy.sh`](deploy/deploy.sh), which pulls `main` (fast-forward only), restarts the service, and waits for `/healthz`. Setup:
  1. On the server, make a checkout (default `/opt/inventory/repo`, owned by the deploy user). The script runs from the checkout. Override `APP_DIR`, `SERVICE` or `HEALTH_URL` in its environment if the defaults differ.
  2. Allow the deploy user to restart only that service: `deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart inventory-api` in `/etc/sudoers.d/inventory-deploy`.
  3. Generate a key just for this: `ssh-keygen -t ed25519 -f deploy_key -N ""`. Add the public key to the deploy user's `~/.ssh/authorized_keys` as `command="/opt/inventory/repo/deploy/deploy.sh",restrict ssh-ed25519 AAAA...`, so the key can run the script and nothing else. The checkout needs read access to the repo (a read-only deploy key on GitHub, or a public repo).
  4. In the repo, create a `production` environment (Settings -> Environments) with secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` (the private key) and `DEPLOY_KNOWN_HOSTS` (output of `ssh-keyscan -t ed25519 <host>`, checked against the server's real fingerprint).
  5. The server must accept SSH from GitHub's runners (port 22 open, not limited to your own IPs).
- **Backups**: the database is the only state. Take SQLite `.backup` copies on a schedule, and keep one off the server.

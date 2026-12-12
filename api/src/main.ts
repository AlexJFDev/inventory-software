import { existsSync } from 'node:fs';
import { openDb } from './db/index.ts';
import { createApp } from './http/server.ts';

// Load api/.env if present. Real environment variables (e.g. from systemd) take precedence.
const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const tokenHash = process.env.INVENTORY_TOKEN_HASH ?? '';
if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
  console.error('INVENTORY_TOKEN_HASH must be a 64-char lowercase sha256 hex digest (see: npm run gen-token), set in api/.env or the environment. Refusing to start.');
  process.exit(1);
}
// Default: the local Vite dev server. Set ALLOWED_ORIGINS explicitly in production.
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()).filter(Boolean);
const db = openDb(process.env.DB_PATH ?? './inventory.db');
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 8787);

createApp(db, { tokenHash, allowedOrigins }).listen(port, host, () => {
  console.log(`inventory-api listening on ${host}:${port}; origins: ${allowedOrigins.join(', ') || '(none)'}`);
});

import { hashToken, newToken } from '../src/http/auth.ts';

const token = newToken();
console.log('Token (paste into the web login; keep it secret, it is not stored anywhere):');
console.log(token);
console.log('\nServer env (stores only the hash):');
console.log(`INVENTORY_TOKEN_HASH=${hashToken(token)}`);

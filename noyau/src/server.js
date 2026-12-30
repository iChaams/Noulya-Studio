import { readFileSync } from 'node:fs';
import { openDb } from './db.js';
import { createVault } from './crypto.js';
import { createMailer } from './mail.js';
import { createApp } from './app.js';

process.umask(0o077);
const env = process.env;
const vault = createVault(env.DATA_KEY_FILE ? readFileSync(env.DATA_KEY_FILE, 'utf8') : env.DATA_KEY);
const db = openDb(env.DB_PATH || './data/maboutique.db');
const app = createApp({ env, db, vault, mailer: createMailer(env) });

const server = app.listen(Number(env.PORT || 3000), () => console.log(`maboutique-site à l'écoute sur :${env.PORT || 3000}`));
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;

process.on('SIGTERM', () => server.close(() => {
  db.close();
  process.exit(0);
}));

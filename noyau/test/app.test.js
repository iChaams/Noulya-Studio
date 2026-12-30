import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { createVault } from '../src/crypto.js';
import { createApp } from '../src/app.js';
import { ipKey } from '../src/security.js';
import { followCatalogue, publicationState, publishProduct, unpublishProduct } from '../src/catalogue.js';
import { createMondialRelay } from '../src/mondialrelay.js';

const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'Tr0ub4dour&zebre-bleu';
const ALICE = {
  email: 'alice@example.com', username: 'alice', password: PASSWORD, firstName: 'Alice', lastName: 'Durand',
  acceptTerms: true,
};

async function start(t, extraEnv = {}) {
  const mails = [];
  const record = (type) => async (to, ...rest) => { mails.push({ type, to, url: rest.at(-1) }); };
  const mailer = {
    sendVerification: record('verify'), sendReset: record('reset'),
    sendAlreadyRegistered: record('exists'), sendSecurityAlert: record('alert'), sendWelcome: record('welcome'),
    sendLoginCode: record('code'),
    sendContact: async (to, m) => { mails.push({ type: 'contact', to, ...m }); },
    sendOrderPaid: record('paid'), sendNewOrder: record('neworder'), sendOrderShipped: record('shipped'),
    sendOrderCancelled: record('cancelled'), sendCancelNotice: record('cancelnotice'), sendEmailChange: record('email'),
    sendNotificationConfirm: record('notify'),
    sendClaimReply: record('claimreply'),
  };
  const sessions = new Map();
  const refunds = { done: [], failure: null };
  const payments = {
    async refund(session) {
      if (refunds.failure) throw Object.assign(new Error('refund'), { type: refunds.failure });
      refunds.done.push(session);
    },
    async createSession(order) {
      const id = `cs_${sessions.size + 1}`;
      const amount_total = order.items.reduce((sum, i) => sum + i.price * i.qty, order.shipping.price);
      sessions.set(id, {
        id, status: 'open', payment_status: 'unpaid', amount_total, currency: 'eur',
        client_reference_id: String(order.orderId),
      });
      return { id, url: `https://pay.test/${id}` };
    },
    retrieve: async (id) => ({ ...sessions.get(id) }),
    expire: async (id) => {
      if (sessions.get(id).status !== 'open') throw new Error('not open');
      sessions.get(id).status = 'expired';
    },
    parseEvent: (raw, signature) => {
      if (signature !== 'valid') throw new Error('signature');
      return JSON.parse(raw);
    },
  };
  const oauthProfile = { id: 'g-1', email: ALICE.email, emailVerified: true, name: 'Alice Durand' };
  const providers = {
    has: (n) => n === 'google',
    list: () => [{ name: 'google', label: 'Google' }],
    authorizeUrl: (n, state) => `https://idp.test/?state=${state}`,
    exchange: async () => oauthProfile,
  };
  const db = openDb(':memory:');
  const vault = createVault(randomBytes(32).toString('base64'));
  const mediaDir = mkdtempSync(join(tmpdir(), 'maboutique-'));
  const env = {
    RELAY_DEMO: 'true',
    BASE_URL: ORIGIN, HIBP_CHECK: 'false', ADMIN_EMAILS: `${ALICE.email},wiam@example.com`, MEDIA_DIR: mediaDir,
    SELLER_NAME: 'Maboutique', SELLER_ADDRESS: '1 rue du Test;69001 Lyon', SELLER_SIRET: '000 000 000 00000',
    ...extraEnv,
  };
  const geoCalls = [];
  const fetcher = async (target) => {
    geoCalls.push(new URL(target));
    if (target.includes('geocodage')) {
      return Response.json({ features: [
        { properties: { type: 'housenumber', name: '10 Rue de la Barre', postcode: '69002', city: 'Lyon' },
          geometry: { coordinates: [4.83, 45.75] } },
        { properties: { type: 'municipality', name: 'Lyon', postcode: '69001', city: 'Lyon' } },
      ] });
    }
    if (target.includes('photon')) {
      const street = (properties) => ({ properties: { countrycode: 'NL', city: 'Amsterdam', postcode: '1012 LG', ...properties } });
      return Response.json({ features: [
        street({ type: 'street', name: 'Damrak', postcode: '1012 LP' }),
        street({ type: 'house', name: 'Hôtel', street: 'Damrak' }),
        street({ type: 'house', name: 'Musée', street: 'Damrak' }),
        street({ type: 'house', street: 'Damrak', housenumber: '5' }),
        street({ type: 'street', name: 'Sans code', postcode: undefined }),
        street({ type: 'street', name: 'Ailleurs', countrycode: 'BE' }),
      ] });
    }
    if (target.includes('codePostal=99999')) throw new Error('indisponible');
    return Response.json([{ nom: 'Grenoble', codesPostaux: ['38000', '38100'] }]);
  };
  const app = createApp({ env, db, vault, mailer, providers, payments, fetcher });
  const server = app.listen(0);
  t.after(() => {
    server.close();
    rmSync(mediaDir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  function client() {
    const jar = new Map();
    return async (method, path, body, headers = {}) => {
      const res = await fetch(url + path, {
        method, redirect: 'manual',
        headers: {
          Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
          ...(method === 'GET' ? {} : { Origin: ORIGIN, 'Content-Type': 'application/json' }),
          ...headers,
        },
        body: method === 'GET' ? undefined : JSON.stringify(body || {}),
      });
      for (const c of res.headers.getSetCookie()) {
        const [k, v] = c.split(';')[0].split('=');
        if (v) jar.set(k, v); else jar.delete(k);
      }
      return {
        status: res.status, location: res.headers.get('location'), cookies: res.headers.getSetCookie(),
        type: res.headers.get('content-type'),
        body: await res.json().catch(() => null),
      };
    };
  }
  const tokenOf = (type) => new URL(mails.findLast((m) => m.type === type).url).hash.slice('#token='.length);
  const stateOf = (location) => new URL(location).searchParams.get('state');

  async function oauth(call) {
    const { location } = await call('GET', '/api/oauth/google/start');
    return call('GET', `/api/oauth/google/callback?code=abc&state=${stateOf(location)}`);
  }

  const lastCode = () => mails.findLast((m) => m.type === 'code').url;

  async function secondStep(call, mfaToken, remember) {
    await call('POST', '/api/login/2fa/email', { mfaToken });
    return call('POST', '/api/login/2fa', { mfaToken, code: lastCode(), remember });
  }

  // Seul l'administrateur a une seconde étape après le fournisseur.
  async function oauthLogin(call) {
    const res = await oauth(call);
    const token = res.location.match(/#mfa=([^&]+)/)?.[1];
    return token ? secondStep(call, token) : res;
  }

  // Preuve demandée pour les actions sensibles : mot de passe et code reçu par e-mail.
  async function proof(call) {
    await call('POST', '/api/me/2fa/email-code');
    return { password: PASSWORD, code: lastCode() };
  }

  async function linkGoogle(call) {
    const { body } = await call('POST', '/api/oauth/google/link', await proof(call));
    return call('GET', `/api/oauth/google/callback?code=abc&state=${stateOf(body.url)}`);
  }

  async function signUp(call, remember) {
    await call('POST', '/api/register', ALICE);
    await call('POST', '/api/verify', { token: tokenOf('verify'), password: PASSWORD });
    const { body } = await call('POST', '/api/login', { email: ALICE.email, password: PASSWORD });
    return secondStep(call, body.mfaToken, remember);
  }

  async function customer(email = 'carol@example.com', id = 'g-3') {
    const call = client();
    Object.assign(oauthProfile, { id, email });
    await oauthLogin(call);
    await call('POST', '/api/me/complete', { acceptTerms: true });
    return call;
  }

  return { app, db, mediaDir, mails, sessions, refunds, geoCalls, client, customer, tokenOf, oauth, oauthLogin, secondStep, lastCode, proof, linkGoogle, signUp, oauthProfile };
}

test('mode vitrine : seuls le catalogue et le contact répondent', async (t) => {
  const { client, mails } = await start(t, { SHOWCASE: 'true' });
  const call = client();
  const message = { name: 'Bob', email: 'bob@example.com', subject: 'Taille', message: 'Une question sur un article.' };

  assert.equal((await call('GET', '/api/shop/config')).body.showcase, true);
  assert.equal((await call('GET', '/api/products')).status, 200);
  assert.equal((await call('POST', '/api/contact', message)).status, 200);
  assert.equal(mails.at(-1).type, 'contact');
  assert.equal((await call('POST', '/api/contact', message, { Origin: 'https://evil.example' })).status, 403);
  for (const [method, path] of [['POST', '/api/register'], ['POST', '/api/login'], ['POST', '/API/Register'],
    ['GET', '/api/me'], ['GET', '/api/oauth/google/start'], ['POST', '/api/orders'], ['POST', '/api/stripe/webhook'],
    ['GET', '/api/admin/products'], ['POST', '/api/admin/publish/1'], ['DELETE', '/api/admin/publish/1'], ['GET', '/api/address']]) {
    assert.equal((await call(method, path, ALICE)).status, 404, `${method} ${path}`);
  }
});

test('base existante : la colonne de statut disparaît, les annonces restent', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'maboutique-db-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'maboutique.db');
  const old = openDb(path);
  old.exec("ALTER TABLE products ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'");
  old.exec(`INSERT INTO products (name, category, material, stones, description, price_cents, stock, search)
    VALUES ('article-b', 'nouveautes', '', '', '', 1500, 2, 'article-b')`);
  old.close();
  const db = openDb(path);
  t.after(() => db.close());
  assert.equal(db.prepare('SELECT * FROM products').get().name, 'article-b');
  assert.equal('status' in db.prepare('SELECT * FROM products').get(), false);
});

test('publication : annonce par annonce, avec ses photos, et retrait de la seule production', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'maboutique-pub-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = openDb(':memory:');
  const add = (name) => Number(source.prepare(`INSERT INTO products
    (name, category, material, stones, description, price_cents, stock, featured, search)
    VALUES (?, 'nouveautes', '', '', '', 1500, 2, 0, ?)`).run(name, name).lastInsertRowid);
  const [ring, bangle] = [add('article-a'), add('article-b')];
  add('secret');
  const photo = `${'a'.repeat(32)}.png`;
  writeFileSync(join(dir, photo), 'img');
  source.prepare('INSERT INTO product_images (product_id, file) VALUES (?, ?)').run(bangle, photo);
  const published = join(dir, 'out');
  assert.equal(publishProduct(source, dir, published, 999), false);
  publishProduct(source, dir, published, bangle);
  publishProduct(source, dir, published, ring);

  const target = openDb(':memory:');
  assert.deepEqual(publicationState(source, published), { ids: [ring, bangle], changed: [] });
  source.prepare('UPDATE products SET price_cents = 1600 WHERE id = ?').run(ring);
  assert.deepEqual(publicationState(source, published).changed, [ring]);
  publishProduct(source, dir, published, ring);
  assert.deepEqual(publicationState(source, published).changed, []);
  const reload = followCatalogue(target, published);
  const names = () => target.prepare('SELECT name FROM products ORDER BY id').all().map((p) => p.name);
  assert.deepEqual(names(), ['article-a', 'article-b']);
  assert.ok(existsSync(join(published, 'media', photo)));

  unpublishProduct(dir, published, bangle);
  reload();
  assert.deepEqual(names(), ['article-a']);
  assert.ok(!existsSync(join(published, 'media', photo)));
  assert.equal(source.prepare('SELECT COUNT(*) AS n FROM products').get().n, 3);
});

test('suggestions d’adresses : réservées aux connectés, filtrées, sans erreur si le service tombe', async (t) => {
  const { client, customer, geoCalls } = await start(t);
  assert.equal((await client()('POST', '/api/geo/streets', { q: '10 rue de la' })).status, 401);
  assert.equal(geoCalls.length, 0);

  const call = await customer();
  const streets = await call('POST', '/api/geo/streets', { q: '10 rue de la', postalCode: '69002&limit=999' });
  assert.deepEqual(streets.body.items, [{ line1: '10 Rue de la Barre', postalCode: '69002', city: 'Lyon' }]);
  assert.equal(geoCalls[0].searchParams.get('postcode'), null);
  assert.equal(geoCalls[0].searchParams.get('limit'), '8');

  // Code postal resté d'une autre adresse : il n'exclut pas les autres résultats.
  geoCalls.length = 0;
  const stale = await call('POST', '/api/geo/streets', { q: '10 rue de la', postalCode: '28013' });
  assert.deepEqual(geoCalls.map((u) => u.searchParams.get('postcode')), ['28013', null]);
  assert.equal(stale.body.items.length, 1);

  const abroad = await call('POST', '/api/geo/streets', { q: 'Damrak 70', country: 'NL', postalCode: '1012 lg' });
  assert.deepEqual(abroad.body.items.map((a) => `${a.line1}, ${a.postalCode}`),
    ['Damrak 70, 1012 LG', 'Damrak 70, 1012 LP']);
  assert.equal(geoCalls.at(-1).searchParams.get('q'), 'Damrak');
  assert.equal(geoCalls.at(-1).searchParams.get('countrycode'), 'NL');
  const unserved = await call('POST', '/api/geo/streets', { q: 'Main Street', country: 'US' });
  assert.deepEqual(unserved.body.items, []);

  const cities = await call('POST', '/api/geo/cities', { city: 'Grenoble' });
  assert.deepEqual(cities.body.items, [{ city: 'Grenoble', postalCodes: ['38000', '38100'] }]);
  const down = await call('POST', '/api/geo/cities', { postalCode: '99999' });
  assert.deepEqual([down.status, down.body.items], [200, []]);

  const relays = (await call('POST', '/api/relays', { q: '10 rue de la Barre Lyon' })).body;
  assert.equal(relays.items.length, 6);
  assert.ok(relays.items.every((p, i, all) => p.city === 'Lyon' && (!i || p.distance >= all[i - 1].distance)));
});

test('Mondial Relay : requête signée, réponse lue et triée, erreur signalée', async () => {
  const env = { MR_ENSEIGNE: 'TEST1234', MR_PRIVATE_KEY: 'secret' };
  assert.equal(createMondialRelay({}), null);

  const point = (num, name, lat) => `<PointRelais_Details><Num>${num}</Num><LgAdr1>${name}</LgAdr1><LgAdr3>1 RUE A</LgAdr3>`
    + `<CP>69002</CP><Ville>LYON</Ville><Latitude>${lat}</Latitude><Longitude>4,8300000</Longitude></PointRelais_Details>`;
  let sent;
  let reply = `<STAT>0</STAT>${point('2', 'LOIN', '45,7600000')}${point('1', 'PRESSE &amp; CO', '45,7510000')}`;
  const search = createMondialRelay(env, async (url, options) => {
    sent = options.body;
    return new Response(reply);
  });
  const items = await search({ lat: 45.75, lon: 4.83, postalCode: '69002' });
  assert.deepEqual(items.map((p) => [p.id, p.name, p.distance]), [['1', 'PRESSE & CO', 111], ['2', 'LOIN', 1112]]);
  const signature = createHash('md5').update('TEST1234FR6900224R010secret').digest('hex').toUpperCase();
  assert.ok(sent.includes(`<Security>${signature}</Security>`));
  assert.ok(!sent.includes('secret'));

  reply = '<STAT>95</STAT>';
  await assert.rejects(search({ lat: 45.75, lon: 4.83, postalCode: '69002' }), /STAT 95/);
});

test('livreurs : la base existante passe à Colissimo en France et Delivengo à l’étranger, une seule fois', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'maboutique-db-')), 'n.db');
  const old = openDb(path);
  old.exec(`PRAGMA user_version = 1; DELETE FROM shipping_methods; ALTER TABLE shipping_methods DROP COLUMN zone;
    INSERT INTO shipping_methods (name, description, price_cents, relay) VALUES ('Mondial Relay', '', 500, 1), ('Delivengo', '', 700, 0);`);
  old.close();
  const rows = (db) => db.prepare('SELECT name, zone, price_cents AS price FROM shipping_methods ORDER BY id').all()
    .map((m) => `${m.name} ${m.zone} ${m.price}`);
  const expected = ['Mondial Relay fr 500', 'Delivengo eu 700', 'Colissimo fr 690', 'Mondial Relay eu 650'];
  const migrated = openDb(path);
  assert.deepEqual(rows(migrated), expected);
  // Un retrait fait ensuite par l'administrateur est conservé.
  migrated.exec("DELETE FROM shipping_methods WHERE name = 'Colissimo'");
  migrated.close();
  const reopened = openDb(path);
  assert.deepEqual(rows(reopened), expected.filter((r) => !r.startsWith('Colissimo')));
  reopened.close();
});

test('étranger : modes de livraison et code postal selon le pays', async (t) => {
  const { client, customer, signUp } = await start(t);
  const admin = client();
  await signUp(admin);
  const shop = await customer();
  const { body: product } = await admin('POST', '/api/admin/products', { ...RING, status: 'published' });
  const { body: { methods, countries } } = await shop('GET', '/api/shipping');
  assert.deepEqual(countries.map((c) => c.code), ['FR', 'BE', 'LU', 'NL', 'ES', 'PT']);
  // Pays prérempli d'après Cloudflare, ramené à la France s'il n'est pas livré.
  for (const [header, expected] of [['BE', 'BE'], ['US', 'FR'], [undefined, 'FR']]) {
    const headers = header ? { 'CF-IPCountry': header } : {};
    assert.equal((await shop('GET', '/api/shipping', undefined, headers)).body.country, expected);
  }
  const method = (name, zone) => methods.find((m) => m.name === name && m.zone === zone);
  const create = (shipping, change) => shop('POST', '/api/orders', {
    items: [{ id: product.id, qty: 1 }], shippingId: shipping.id, acceptTerms: true, expectedTotal: RING.price + shipping.price,
    address: { ...ADDRESS, countryCode: 'NL', postalCode: '1012 lg', city: 'Amsterdam', ...change },
  });
  assert.equal((await create(method('Colissimo', 'fr'))).status, 400);
  assert.equal((await create(method('Delivengo', 'eu'), { postalCode: '69001' })).status, 400);
  assert.equal((await create(method('Delivengo', 'eu'), { countryCode: 'US' })).status, 400);
  assert.equal((await create(method('Delivengo', 'eu'), { countryCode: 'FR', postalCode: '69001' })).status, 400);
  const { status, body } = await create(method('Delivengo', 'eu'));
  assert.equal(status, 201);
  const { address } = (await shop('GET', `/api/orders/${body.id}`)).body;
  assert.deepEqual([address.country, address.postalCode], ['Pays-Bas', '1012 LG']);

  const { body: relays } = await shop('POST', '/api/relays', { q: 'Damrak 1 1012 LG Amsterdam', country: 'NL' });
  assert.deepEqual([relays.items.length, relays.items[0].postalCode, relays.items[0].city], [6, '1012 LG', 'Amsterdam']);
});

test('mail de bienvenue une seule fois, à la validation (e-mail ou fournisseur)', async (t) => {
  const { mails, client, oauthLogin, signUp, oauthProfile } = await start(t);
  const welcomed = () => mails.filter((m) => m.type === 'welcome').map((m) => m.to);
  await signUp(client());
  assert.deepEqual(welcomed(), [ALICE.email]);

  Object.assign(oauthProfile, { id: 'g-2', email: 'bob@example.com' });
  const call = client();
  await oauthLogin(call);
  assert.equal(welcomed().length, 1);
  await call('POST', '/api/me/complete', { acceptTerms: true });
  await oauthLogin(client());
  assert.deepEqual(welcomed(), [ALICE.email, 'bob@example.com']);
});

test('cookie persistant seulement avec « Rester connecté » (mot de passe et Google)', async (t) => {
  const { client, signUp, secondStep, oauthProfile } = await start(t, { ADMIN_EMAILS: 'wiam@example.com' });
  const persistent = (res) => res.cookies.find((c) => /^(__Host-)?sid=/.test(c)).includes('Max-Age=2592000');
  assert.equal(persistent(await signUp(client())), false);
  const credentials = { email: ALICE.email, password: PASSWORD };
  const call = client();
  const { body: { mfaToken } } = await call('POST', '/api/login', credentials);
  assert.equal(persistent(await secondStep(call, mfaToken, true)), true);

  oauthProfile.authoritative = true;
  for (const [query, expected] of [['', false], ['?remember=1', true]]) {
    const call = client();
    const { location } = await call('GET', `/api/oauth/google/start${query}`);
    const state = new URL(location).searchParams.get('state');
    const redirect = await call('GET', `/api/oauth/google/callback?code=abc&state=${state}`);
    assert.equal(persistent(redirect), expected, query);
  }
});

test('administrateur : jamais de session persistante, même avec « Rester connecté »', async (t) => {
  const { client, signUp, secondStep } = await start(t);
  await signUp(client());
  const call = client();
  const { body: { mfaToken } } = await call('POST', '/api/login', { email: ALICE.email, password: PASSWORD });
  const done = await secondStep(call, mfaToken, true);
  assert.ok(!done.cookies.some((c) => c.includes('Max-Age=2592000')));
});

test('Google faisant autorité sur l’adresse : le compte existant est connecté directement', async (t) => {
  const { client, oauthLogin, signUp, oauthProfile } = await start(t);
  await signUp(client());
  oauthProfile.authoritative = true;
  const call = client();
  assert.equal((await oauthLogin(call)).status, 200);
  const me = await call('GET', '/api/me');
  assert.deepEqual([me.body.username, me.body.providers], [ALICE.username, ['google']]);
});

test('inscription, confirmation, connexion ; aucune donnée personnelle en clair dans la base', async (t) => {
  const { db, client, signUp } = await start(t);
  const call = client();
  assert.equal((await signUp(call)).status, 200);
  const me = await call('GET', '/api/me');
  assert.equal(me.body.email, ALICE.email);

  const dump = JSON.stringify(['users', 'sessions', 'tokens'].map((n) => db.prepare(`SELECT * FROM ${n}`).all()));
  for (const secret of [ALICE.email, 'Durand', PASSWORD]) assert.ok(!dump.includes(secret), secret);
});

test('mot de passe sans toutes les catégories de caractères refusé à l’inscription', async (t) => {
  const { client } = await start(t);
  const call = client();
  for (const password of ['sans-majuscule-42', 'SANS-MINUSCULE-42', 'Sans-aucun-chiffre', 'SansCaractereSpecial42']) {
    assert.equal((await call('POST', '/api/register', { ...ALICE, password })).status, 400, password);
  }
});

test('inscription OAuth : bloquée tant que les conditions ne sont pas acceptées', async (t) => {
  const { client, oauthLogin } = await start(t);
  const call = client();
  await oauthLogin(call);
  assert.equal((await call('GET', '/api/me')).body.needsCompletion, true);
  assert.equal((await call('PATCH', '/api/me', { firstName: 'Bob' })).status, 403);
  assert.equal((await call('POST', '/api/me/complete', {})).status, 400);
  const done = await call('POST', '/api/me/complete', { acceptTerms: true });
  assert.equal(done.body.needsCompletion, false);
});

test('une adresse inscrite par un tiers ne lui donne aucun accès', async (t) => {
  const { client, tokenOf, oauth } = await start(t);
  const attacker = client();
  await attacker('POST', '/api/register', { ...ALICE, username: 'mallory', password: 'Mot-de-passe-pirate-42' });
  const victim = client();
  assert.equal((await victim('POST', '/api/verify', { token: tokenOf('verify'), password: PASSWORD })).status, 403);
  assert.match((await oauth(victim)).location, /^\/login\.html#mfa=/);
  const login = await attacker('POST', '/api/login', { email: ALICE.email, password: 'Mot-de-passe-pirate-42' });
  assert.equal(login.status, 401);
});

test('pas de fusion OAuth automatique ; liaison explicite depuis le profil', async (t) => {
  const { client, oauth, linkGoogle, signUp } = await start(t);
  const call = client();
  await signUp(call);
  assert.equal((await oauth(client())).location, '/login.html?error=exists');
  assert.equal((await call('POST', '/api/oauth/google/link', { password: 'faux' })).status, 403);
  assert.equal((await linkGoogle(call)).location, '/profile.html');
  assert.match((await oauth(client())).location, /^\/login\.html#mfa=/);
});

const RING = {
  name: 'Article Éclat', category: 'nouveautes', material: 'standard', stones: 'Cristal', description: 'Fine et discrète.',
  price: 12900, stock: 2, featured: false,
};

test('catalogue : administration réservée, recherche et photos', async (t) => {
  const { client, signUp } = await start(t);
  const admin = client();
  const visitor = client();
  await signUp(admin);
  assert.equal((await visitor('POST', '/api/admin/products', RING)).status, 401);

  const menu = async () => (await visitor('GET', '/api/shop/config')).body.menu;
  assert.deepEqual(await menu(), []);
  const { body: product } = await admin('POST', '/api/admin/products', RING);
  assert.deepEqual(await menu(), ['nouveautes']);
  const found = async (query) => (await visitor('GET', `/api/products?${query}`)).body.total;
  assert.equal(await found('q=eclat+cristal&category=nouveautes&min=100&max=200'), 1);
  assert.equal(await found('q=%25'), 0);
  assert.equal(await found(`ids=${product.id},999`), 1);

  const upload = (data) => admin('POST', `/api/admin/products/${product.id}/images`, { data: data.toString('base64') });
  assert.equal((await upload(Buffer.from('<svg onload=alert(1)>'))).status, 400);
  // Plus de 10 ko : la limite élargie de l'envoi de photos s'applique.
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20_000)]);
  const { body: { images: [image] } } = await upload(jpeg);
  assert.equal((await visitor('GET', image.url)).status, 200);
  await admin('DELETE', `/api/admin/products/${product.id}`);
  assert.equal((await visitor('GET', image.url)).status, 404);

  const sizes = [{ size: '50', stock: 2 }, { size: '52', stock: 3 }];
  const { body: sized } = await admin('POST', '/api/admin/products', { ...RING, status: 'published', sizes });
  const shown = (await visitor('GET', `/api/products/${sized.id}`)).body;
  assert.deepEqual([shown.stock, shown.sizes], [5, sizes]);
  for (const bad of [[sizes[0], sizes[0]], [{ size: '50', stock: null }], [{ size: '<b>', stock: 1 }]]) {
    assert.equal((await admin('PUT', `/api/admin/products/${sized.id}`, { ...RING, sizes: bad })).status, 400);
  }
});

test('commande : prix du serveur, stock réservé puis libéré, paiement vérifié', async (t) => {
  const { app, db, mails, sessions, client, customer, signUp } = await start(t);
  const call = client();
  await signUp(call);
  const shop = await customer();
  const { body: product } = await call('POST', '/api/admin/products', { ...RING, status: 'published' });
  const { body: { methods } } = await call('GET', '/api/shipping');
  const relay = methods.find((m) => m.relay);
  const stock = async () => (await call('GET', `/api/products/${product.id}`)).body.stock;
  const order = {
    items: [{ id: product.id, qty: 2, price: 1 }], shippingId: relay.id, relay: 'Tabac du centre, Lyon',
    address: { firstName: 'Alice', lastName: 'Durand', line1: '1 rue Neuve', postalCode: '69001', city: 'Lyon', phone: '0601020304' },
    acceptTerms: true, expectedTotal: 2 * RING.price + relay.price,
  };
  const create = (change = {}) => shop('POST', '/api/orders', { ...order, ...change });

  assert.equal((await create({ expectedTotal: 2 })).status, 409);
  assert.equal((await create({ items: [{ id: product.id, qty: 3 }] })).status, 409);
  assert.equal((await create({ acceptTerms: false })).status, 400);
  assert.equal((await create({ billing: { ...order.address, postalCode: 'abc' } })).status, 400);
  assert.equal(await stock(), 2);

  // Une nouvelle commande remplace la précédente sans cumuler les réservations.
  assert.equal((await create()).status, 201);
  assert.equal((await create()).body.id, 2);
  assert.equal(await stock(), 0);
  assert.equal(sessions.get('cs_1').status, 'expired');
  assert.doesNotMatch(db.prepare('SELECT data_enc FROM orders WHERE id = 2').get().data_enc, /Neuve/);

  const other = await customer('bob@example.com', 'g-2');
  assert.equal((await other('GET', '/api/orders/2')).status, 404);
  assert.equal((await other('POST', '/api/orders/2/cancel')).status, 404);

  // Facturation : par défaut l'adresse de livraison, sans téléphone ni point relais.
  assert.equal((await shop('GET', '/api/orders/2')).body.billing.line1, '1 rue Neuve');
  assert.equal((await shop('GET', '/api/orders/2/invoices/invoice')).status, 404);

  const webhook = (signature) => shop('POST', '/api/stripe/webhook',
    { type: 'checkout.session.completed', data: { object: sessions.get('cs_2') } },
    { Origin: 'https://stripe.com', 'stripe-signature': signature });
  Object.assign(sessions.get('cs_2'), { status: 'complete', payment_status: 'paid', amount_total: 100 });
  await webhook('valid');
  assert.equal((await shop('GET', '/api/orders/2')).body.status, 'pending');
  sessions.get('cs_2').amount_total = order.expectedTotal;
  assert.equal((await webhook('forged')).status, 400);
  assert.equal((await webhook('valid')).status, 200);
  await webhook('valid');
  assert.equal((await shop('GET', '/api/orders/2')).body.status, 'paid');
  assert.equal((await shop('POST', '/api/orders/2/cancel')).body.status, 'paid');
  assert.equal(await stock(), 0);
  assert.deepEqual(mails.filter((m) => m.type === 'paid').map((m) => m.to), ['carol@example.com']);

  const { body: { invoices } } = await shop('GET', '/api/orders/2');
  assert.deepEqual(invoices.map((i) => i.number.replace(/-\d{4}-/, '-')), ['F-000001']);
  const pdf = await shop('GET', '/api/orders/2/invoices/invoice');
  assert.deepEqual([pdf.status, pdf.type], [200, 'application/pdf']);
  assert.equal((await other('GET', '/api/orders/2/invoices/invoice')).status, 404);
  assert.equal((await other('GET', '/api/admin/invoices')).status, 403);
  assert.doesNotMatch(db.prepare('SELECT data_enc FROM invoices').get().data_enc, /Neuve/);

  assert.equal((await call('PUT', '/api/admin/orders/2', { tracking: '8X123' })).status, 200);
  assert.equal((await shop('GET', '/api/orders/2')).body.tracking, '8X123');

  // Abandon : le stock revient à l'expiration.
  await call('PUT', `/api/admin/products/${product.id}`, { ...RING, status: 'published' });
  await create();
  db.prepare("UPDATE orders SET expires_at = 0 WHERE status = 'pending'").run();
  await app.locals.sweepOrders();
  assert.equal(await stock(), 2);
});

const ADDRESS = { firstName: 'Alice', lastName: 'Durand', line1: '1 rue Neuve', postalCode: '69001', city: 'Lyon', phone: '0601020304' };

test('annulation d’une commande payée : remboursée une fois, stock remis, expédition bloquée', async (t) => {
  const { app, mails, sessions, refunds, client, customer, signUp } = await start(t);
  const call = client();
  await signUp(call);
  const shop = await customer();
  const { body: product } = await call('POST', '/api/admin/products', { ...RING, status: 'published' });
  const { body: { methods } } = await call('GET', '/api/shipping');
  const home = methods.find((m) => !m.relay);
  await shop('POST', '/api/orders', {
    items: [{ id: product.id, qty: 2 }], shippingId: home.id, address: ADDRESS, acceptTerms: true,
    expectedTotal: 2 * RING.price + home.price,
  });
  Object.assign(sessions.get('cs_1'), { status: 'complete', payment_status: 'paid' });
  assert.equal((await shop('GET', '/api/orders/1')).body.status, 'paid');
  const stock = async () => (await call('GET', `/api/products/${product.id}`)).body.stock;
  const cancel = () => shop('POST', '/api/orders/1/cancel', { refund: true });

  // Refus certain de Stripe : la commande reste payée.
  refunds.failure = 'StripeInvalidRequestError';
  assert.equal((await cancel()).status, 502);
  assert.equal((await shop('GET', '/api/orders/1')).body.status, 'paid');

  // Issue inconnue : expédition bloquée, puis remboursement relancé.
  refunds.failure = 'StripeConnectionError';
  assert.equal((await cancel()).status, 502);
  assert.equal((await call('PUT', '/api/admin/orders/1', { tracking: 'X' })).status, 409);
  assert.equal(await stock(), 0);
  refunds.failure = null;
  await app.locals.sweepOrders();

  const { body: [order] } = await shop('GET', '/api/orders');
  assert.deepEqual([order.status, order.refunded], ['cancelled', true]);
  assert.equal((await cancel()).body.status, 'cancelled');
  assert.equal(await stock(), 2);
  assert.deepEqual(refunds.done, ['cs_1']);
  const { body: { list } } = await call('GET', '/api/admin/invoices');
  assert.deepEqual(list.map((i) => [i.kind, Math.sign(i.total)]), [['credit', -1], ['invoice', 1]]);
  assert.equal((await shop('GET', '/api/orders/1/invoices/credit')).status, 200);
  assert.equal(mails.filter((m) => m.type === 'cancelled').length, 1);
});

test('fonctions retirées : listes vides et rien ne s’enregistre', async (t) => {
  const { client } = await start(t, { FONCTIONS_RETIREES: 'souhaits, reclamations' });
  const call = client();
  for (const path of ['/api/wishlist', '/api/claims', '/api/admin/claims']) {
    assert.deepEqual((await call('GET', path)).body, [], path);
  }
  assert.equal((await call('PUT', '/api/wishlist/1')).status, 404);
  assert.equal((await call('POST', '/api/claims', {})).status, 404);
  assert.equal((await call('GET', '/api/shipping')).status, 200);
});

test('liste de souhaits, adresses et export : réservés à leur propriétaire, adresses chiffrées', async (t) => {
  const { db, client, signUp, oauthLogin, oauthProfile } = await start(t);
  const call = client();
  await signUp(call);
  const { body: product } = await call('POST', '/api/admin/products', { ...RING, status: 'published' });
  assert.equal((await client()('GET', '/api/wishlist')).status, 401);
  await call('PUT', `/api/wishlist/${product.id}`);
  assert.equal((await call('PUT', '/api/wishlist/999')).status, 404);

  assert.equal((await call('POST', '/api/addresses', { ...ADDRESS, postalCode: '97400' })).status, 400);
  const { body: [address] } = await call('POST', '/api/addresses', ADDRESS);
  assert.deepEqual([address.isDefault, address.isBilling], [true, true]);
  // Les deux adresses par défaut sont indépendantes.
  const { body: two } = await call('POST', '/api/addresses', { ...ADDRESS, line1: '2 quai Sud', isBilling: true });
  assert.deepEqual(two.map((a) => [a.isDefault, a.isBilling]), [[true, false], [false, true]]);
  assert.equal((await call('DELETE', `/api/addresses/${two[1].id}`)).body[0].isBilling, true);
  assert.doesNotMatch(db.prepare('SELECT data_enc FROM addresses').get().data_enc, /Neuve/);

  const other = client();
  Object.assign(oauthProfile, { id: 'g-2', email: 'bob@example.com' });
  await oauthLogin(other);
  await other('POST', '/api/me/complete', { acceptTerms: true });
  assert.deepEqual((await other('GET', '/api/addresses')).body, []);
  assert.equal((await other('PUT', `/api/addresses/${address.id}`, ADDRESS)).status, 404);
  assert.equal((await other('DELETE', `/api/addresses/${address.id}`)).status, 404);

  const { body } = await call('GET', '/api/me/export');
  assert.deepEqual([body.profil.email, body.adresses.length, body.listeDeSouhaits.length], [ALICE.email, 1, 1]);
});

test('réclamation : commande du client uniquement, chiffrée, suivie par l’administrateur', async (t) => {
  const { db, mails, sessions, client, customer, signUp } = await start(t);
  const call = client();
  await signUp(call);
  const shop = await customer();
  const { body: product } = await call('POST', '/api/admin/products', { ...RING, status: 'published' });
  const { body: { methods } } = await call('GET', '/api/shipping');
  const home = methods.find((m) => !m.relay);
  await shop('POST', '/api/orders', {
    items: [{ id: product.id, qty: 1 }], shippingId: home.id, address: ADDRESS, acceptTerms: true,
    expectedTotal: RING.price + home.price,
  });
  Object.assign(sessions.get('cs_1'), { status: 'complete', payment_status: 'paid' });
  await shop('GET', '/api/orders/1');
  const claim = { orderId: 1, message: 'Le fermoir est cassé à la réception.' };

  const other = await customer('bob@example.com', 'g-2');
  assert.equal((await other('POST', '/api/claims', claim)).status, 404);
  assert.equal((await shop('POST', '/api/claims', { ...claim, message: 'court' })).status, 400);
  assert.equal((await shop('POST', '/api/claims', claim)).status, 201);
  const sent = mails.filter((m) => m.type === 'contact');
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /NL-000001/);
  assert.doesNotMatch(db.prepare('SELECT data_enc FROM claims').get().data_enc, /fermoir/);
  assert.deepEqual((await other('GET', '/api/claims')).body, []);
  assert.equal((await other('GET', '/api/admin/claims')).status, 403);
  assert.equal((await other('PUT', '/api/admin/claims/1', { status: 'done' })).status, 403);

  // `call` est le compte administrateur.
  assert.equal((await call('PUT', '/api/admin/claims/1', { reply: 'Nous le remplaçons.' })).body.status, 'done');
  const { body: [mine] } = await shop('GET', '/api/claims');
  assert.deepEqual([mine.status, mine.replies[0].text], ['done', 'Nous le remplaçons.']);
  assert.equal(mails.filter((m) => m.type === 'claimreply').length, 1);
});

test('e-mail de notification : réservé à l’administrateur, actif après confirmation', async (t) => {
  const { mails, client, signUp, proof, oauthLogin, oauthProfile } = await start(t);
  const call = client();
  await signUp(call);
  const email = 'boutique@example.com';
  const current = async () => (await call('GET', '/api/me')).body.notificationEmail;
  const change = async (to) => call('POST', '/api/me/notification-email', { email: to, ...(await proof(call)) });

  const other = client();
  Object.assign(oauthProfile, { id: 'g-2', email: 'bob@example.com' });
  await oauthLogin(other);
  await other('POST', '/api/me/complete', { acceptTerms: true });
  assert.equal((await other('POST', '/api/me/notification-email', { email })).status, 403);

  assert.equal((await call('POST', '/api/me/notification-email', { email })).status, 403);
  assert.equal((await change(email)).status, 200);
  assert.equal(await current(), ALICE.email);
  const token = new URL(mails.findLast((m) => m.type === 'notify').url).hash.match(/token=([^&]+)/)[1];
  assert.equal((await client()('POST', '/api/notification-email/confirm', { token })).status, 200);
  assert.equal((await client()('POST', '/api/notification-email/confirm', { token })).status, 400);
  assert.equal(await current(), email);

  assert.equal((await change(ALICE.email)).status, 200);
  assert.equal(await current(), ALICE.email);
});

test('administrateur : rôle acquis à la création du compte, commande refusée', async (t) => {
  const { client, customer, signUp } = await start(t);
  await signUp(client());
  const second = await customer('wiam@example.com', 'g-4');
  assert.equal((await second('GET', '/api/me')).body.isAdmin, true);
  assert.equal((await second('POST', '/api/orders', { acceptTerms: true })).status, 403);
});

test('administrateurs déclarés depuis le site : droits immédiats, retrait, réservé aux administrateurs', async (t) => {
  const { client, customer, signUp, proof } = await start(t);
  const call = client();
  await signUp(call);
  const carol = await customer();
  const add = async (email) => call('POST', '/api/admin/admins', { email, ...(await proof(call)) });

  assert.equal((await carol('POST', '/api/admin/admins', { email: 'x@example.com' })).status, 403);
  assert.equal((await call('POST', '/api/admin/admins', { email: 'x@example.com' })).status, 403);
  // Compte existant : session sans second facteur fermée.
  assert.equal((await add('carol@example.com')).status, 201);
  assert.equal((await carol('GET', '/api/me')).status, 401);
  // Compte créé après la déclaration.
  const { body: list } = await add('dan@example.com');
  const dan = await customer('dan@example.com', 'g-5');
  assert.equal((await dan('GET', '/api/me')).body.isAdmin, true);

  const remove = async (email) => call('DELETE', `/api/admin/admins/${encodeURIComponent(list.find((a) => a.email === email).id)}`, await proof(call));
  assert.equal((await remove(ALICE.email)).status, 409);
  assert.equal((await remove('dan@example.com')).status, 200);
  assert.equal((await dan('GET', '/api/me')).body.isAdmin, false);
});

test('changement d’e-mail : effectif après confirmation, sessions fermées, profil conservé', async (t) => {
  const { client, signUp, proof, tokenOf, secondStep } = await start(t);
  const call = client();
  await signUp(call);
  await call('POST', '/api/addresses', ADDRESS);
  const email = 'alice.nouvelle@example.com';
  assert.equal((await call('POST', '/api/me/email', { email, password: 'faux' })).status, 403);
  assert.equal((await call('POST', '/api/me/email', { email, ...(await proof(call)) })).status, 200);
  assert.equal((await call('GET', '/api/me')).body.email, ALICE.email);

  const token = tokenOf('email');
  // Le lien seul ne suffit pas : le mot de passe du compte est exigé.
  assert.equal((await client()('POST', '/api/email/confirm', { token })).status, 403);
  assert.equal((await client()('POST', '/api/email/confirm', { token, password: PASSWORD })).status, 200);
  assert.equal((await client()('POST', '/api/email/confirm', { token, password: PASSWORD })).status, 400);
  assert.equal((await call('GET', '/api/me')).status, 401);

  const { body: { mfaToken } } = await call('POST', '/api/login', { email, password: PASSWORD });
  await secondStep(call, mfaToken);
  const { body: me } = await call('GET', '/api/me');
  assert.deepEqual([me.email, me.lastName], [email, 'Durand']);
  assert.equal((await call('GET', '/api/addresses')).body.length, 1);
});

test('2FA : exigée par mot de passe et pour l’administrateur, pas pour un client Google', async (t) => {
  const { client, oauth, signUp, lastCode, oauthProfile } = await start(t);
  await signUp(client());
  const login = async (call) => (await call('POST', '/api/login', { email: ALICE.email, password: PASSWORD })).body.mfaToken;
  const other = client();
  const mfaToken = await login(other);
  assert.equal((await other('GET', '/api/me')).status, 401);
  await other('POST', '/api/login/2fa/email', { mfaToken });
  const code = lastCode();
  assert.equal((await other('POST', '/api/login/2fa', { mfaToken, code: 'x' })).status, 401);
  assert.equal((await other('POST', '/api/login/2fa', { mfaToken, code })).status, 200);
  assert.equal((await client()('POST', '/api/login/2fa', { mfaToken: await login(client()), code })).status, 401);

  // Le mot de passe seul ne suffit pas pour les actions sensibles.
  assert.equal((await other('POST', '/api/oauth/google/link', { password: PASSWORD })).status, 401);
  const admin = client();
  oauthProfile.authoritative = true;
  assert.match((await oauth(admin)).location, /^\/login\.html#mfa=/);
  assert.equal((await admin('GET', '/api/me')).status, 401);

  Object.assign(oauthProfile, { id: 'g-2', email: 'bob@example.com' });
  const customer = client();
  const { location, cookies } = await oauth(customer);
  assert.equal(location, '/profile.html');
  assert.ok(!cookies.some((c) => c.includes('Max-Age=2592000')));
  assert.equal((await customer('GET', '/api/me')).status, 200);
});

test('2FA : un code encore valable n’est pas renvoyé sans demande, même limite atteinte', async (t) => {
  const { mails, client, signUp, lastCode } = await start(t);
  const call = client();
  await signUp(call);
  const request = (resend) => call('POST', '/api/me/2fa/email-code', { resend });
  const sentCodes = () => mails.filter((m) => m.type === 'code').length;
  const before = sentCodes();

  assert.equal((await request(false)).body.sent, true);
  assert.equal((await request(false)).body.sent, false);
  assert.equal(sentCodes(), before + 1);

  // La connexion a déjà consommé une des 5 demandes autorisées.
  for (let i = 0; i < 3; i++) assert.equal((await request(true)).body.sent, true);
  assert.equal((await request(true)).status, 429);
  assert.equal((await request(false)).body.sent, false);
  const proofData = { password: PASSWORD, code: lastCode() };
  assert.equal((await call('POST', '/api/oauth/google/link', proofData)).status, 200);
});

// Authentificateur logiciel : clé ES256, attestation « none ».
function softPasskey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16);
  const b64 = (v) => Buffer.from(v).toString('base64url');
  const hash = (v) => createHash('sha256').update(v).digest();
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN }));
  const bytes = (v) => Buffer.concat([Buffer.from(v.length < 24 ? [0x40 + v.length] : [0x58, v.length]), v]);
  const text = (v) => Buffer.concat([Buffer.from([0x60 + v.length]), Buffer.from(v)]);
  // Drapeaux : présence et vérification de l'utilisateur, plus données de clé à l'enregistrement.
  const authData = (flags, counter, extra = []) =>
    Buffer.concat([hash('localhost'), Buffer.from([flags, 0, 0, 0, counter]), ...extra]);
  const credential = (response) => ({ id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response });

  return {
    id: b64(id),
    register(challenge) {
      const cose = Buffer.concat([
        Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]), bytes(Buffer.from(x, 'base64url')),
        Buffer.from([0x22]), bytes(Buffer.from(y, 'base64url')),
      ]);
      const data = authData(0x45, 0, [Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
      const attestation = Buffer.concat([
        Buffer.from([0xa3]), text('fmt'), text('none'), text('attStmt'), Buffer.from([0xa0]), text('authData'), bytes(data),
      ]);
      return credential({ clientDataJSON: b64(clientData('webauthn.create', challenge)), attestationObject: b64(attestation) });
    },
    sign(challenge, counter) {
      const client = clientData('webauthn.get', challenge);
      const data = authData(0x05, counter);
      return credential({
        clientDataJSON: b64(client), authenticatorData: b64(data),
        signature: b64(sign('sha256', Buffer.concat([data, hash(client)]), privateKey)),
      });
    },
  };
}

test('clé d’accès : connexion, réponse non rejouable, admin autorisé', async (t) => {
  const { client, signUp, proof } = await start(t);
  const admin = client();
  await signUp(admin);
  const key = softPasskey();
  const { body: registration } = await admin('POST', '/api/me/passkeys/setup', await proof(admin));
  const added = await admin('POST', '/api/me/passkeys', { response: key.register(registration.challenge) });
  assert.equal(added.status, 200);
  assert.equal((await admin('GET', '/api/admin/products')).status, 200);

  const other = client();
  const { body: { mfaToken } } = await other('POST', '/api/login', { email: ALICE.email, password: PASSWORD });
  assert.ok(mfaToken);
  const { body: request } = await other('POST', '/api/login/2fa/passkey', { mfaToken });
  const passkey = key.sign(request.challenge, 1);
  assert.equal((await other('POST', '/api/login/2fa', { mfaToken, passkey })).status, 200);
  const again = await client()('POST', '/api/login', { email: ALICE.email, password: PASSWORD });
  assert.equal((await other('POST', '/api/login/2fa', { mfaToken: again.body.mfaToken, passkey })).status, 401);

  // La suppression exige elle aussi un second facteur.
  assert.equal((await admin('DELETE', `/api/me/passkeys/${key.id}`, { password: PASSWORD })).status, 401);
  const { body: challenge } = await admin('POST', '/api/me/2fa/passkey');
  const removed = await admin('DELETE', `/api/me/passkeys/${key.id}`, { password: PASSWORD, passkey: key.sign(challenge.challenge, 2) });
  assert.equal(removed.status, 200);
  assert.deepEqual((await admin('GET', '/api/me')).body.mfaMethods, ['email']);
});

test('contact : transmis à l’administrateur, piège à robots, validation et limite par IP', async (t) => {
  const { client, mails } = await start(t);
  const call = client();
  const message = { name: 'Bob', email: 'bob@example.com', subject: 'Taille\r\nBcc: x@y.fr', message: 'Bonjour,\nquelle taille ?' };
  const send = (change) => call('POST', '/api/contact', { ...message, ...change });
  assert.equal((await send({ website: 'http://spam' })).status, 200);
  assert.equal(mails.length, 0);
  assert.equal((await send()).status, 200);
  const [mail] = mails;
  assert.deepEqual([mail.to, mail.email, mail.subject, mail.message],
    [ALICE.email, 'bob@example.com', 'TailleBcc: x@y.fr', 'Bonjour,\nquelle taille ?']);
  assert.equal((await send({ email: 'a@b.fr, c@d.fr' })).status, 400);
  assert.equal((await send({ message: 'court' })).status, 400);
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
});

test('réinitialisation : lien à usage unique, anciennes sessions fermées', async (t) => {
  const { client, tokenOf, signUp } = await start(t);
  const call = client();
  await signUp(call);
  await client()('POST', '/api/forgot', { email: ALICE.email });
  const token = tokenOf('reset');
  const password = 'Nouveau-secret-tres-long-7';
  assert.equal((await client()('POST', '/api/reset', { token, password })).status, 200);
  assert.equal((await client()('POST', '/api/reset', { token, password })).status, 400);
  assert.equal((await call('GET', '/api/me')).status, 401);
});

test('sécurité : lien symbolique refusé parmi les photos, IPv6 comptées par /64', async (t) => {
  const { client, mediaDir } = await start(t);
  const name = `${'a'.repeat(32)}.jpg`;
  writeFileSync(join(mediaDir, 'secret'), 'clé');
  symlinkSync(join(mediaDir, 'secret'), join(mediaDir, name));
  assert.equal((await client()('GET', `/api/media/${name}`)).status, 404);
  assert.equal(ipKey('2a01:e0a:1:2:aaaa::1'), ipKey('2a01:e0a:1:2::ffff'));
  assert.notEqual(ipKey('2a01:e0a:1:2::1'), ipKey('2a01:e0a:1:3::1'));
  assert.equal(ipKey('::ffff:192.0.2.1'), '::ffff:192.0.2.1');
});

test('anti-CSRF, anti-force brute et anti-énumération', async (t) => {
  const { client, mails, signUp } = await start(t);
  const call = client();
  await signUp(call);
  assert.equal((await call('POST', '/api/logout-all', {}, { Origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('POST', '/api/logout-all', {}, { 'Content-Type': 'text/plain' })).status, 415);

  const dup = await client()('POST', '/api/register', { ...ALICE, username: 'autre' });
  assert.equal(dup.status, 201);
  assert.equal(mails.at(-1).type, 'exists');
  const again = await client()('POST', '/api/register', { ...ALICE, email: 'bob@example.com', username: 'autre' });
  assert.equal(again.status, 409);

  const bad = client();
  for (let i = 0; i < 10; i++) await bad('POST', '/api/login', { email: ALICE.email, password: 'x' });
  assert.equal((await bad('POST', '/api/login', { email: ALICE.email, password: PASSWORD })).status, 429);
});

test('connexion par nom de profil, sans distinction de casse, avec blocage après 10 échecs', async (t) => {
  const { client, signUp } = await start(t);
  await signUp(client());
  const login = (name, password = PASSWORD) => client()('POST', '/api/login', { email: name, password });
  assert.equal((await login('ALICE')).body.mfaRequired, true);
  assert.equal((await login('inconnu')).status, 401);
  for (let i = 0; i < 10; i++) await login('alice', 'x');
  assert.equal((await login('Alice')).status, 429);
  // Le client n'est pas bloqué depuis une autre adresse.
  const elsewhere = await client()('POST', '/api/login', { email: 'alice', password: PASSWORD }, { 'X-Forwarded-For': '192.0.2.7' });
  assert.equal(elsewhere.body.mfaRequired, true);
});

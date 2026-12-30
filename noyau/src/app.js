import express from 'express';
import { randomBytes } from 'node:crypto';
import {
  createPasswords, createThrottle, rateLimit, ipKey, newToken, sha256, validatePassword, isPwnedPassword,
  cleanString, EMAIL_RE, USERNAME_RE, parseCookies,
} from './security.js';
import { dirname, join } from 'node:path';
import { buildProviders } from './oauth.js';
import { createMfa } from './mfa.js';
import { createPayments } from './payments.js';
import { mountOrders, WEBHOOK_PATH } from './orders.js';
import { mountShop, UPLOAD_PATH } from './shop.js';
import { followCatalogue, publicationState, publishProduct, unpublishProduct } from './catalogue.js';
import { mountAccount } from './account.js';
import { mountClaims } from './claims.js';
import { createNotifications } from './notifications.js';
import { createAdmins } from './admins.js';
import { mountGeo } from './geo.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SESSION_TTL = 30 * DAY;
const SESSION_IDLE = 7 * DAY;
// Sans « Rester connecté » : cookie effacé à la fermeture du navigateur, et 24 h au plus côté serveur.
const SHORT_SESSION_TTL = DAY;
const RECENT_LOGIN = 10 * MINUTE;

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, message, code) => { throw new HttpError(status, message, code); };

// Les seules routes ouvertes au public en mode vitrine.
const PUBLIC_ROUTES = [
  ['GET', /^\/api\/health$/],
  ['GET', /^\/api\/shop\/config$/],
  ['GET', /^\/api\/products(\/\d+)?$/],
  ['GET', /^\/api\/media\/[a-f0-9]{32}\.(jpg|png|webp)$/],
  ['POST', /^\/api\/contact$/],
];

export function createApp({ env, db, vault, mailer, providers: injected, payments = createPayments(env), fetcher }) {
  const baseUrl = (env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
  const { origin, protocol, hostname } = new URL(baseUrl);
  const secure = protocol === 'https:';
  if (!secure && !['localhost', '127.0.0.1'].includes(hostname)) throw new Error('BASE_URL doit être en https.');
  const showcase = env.SHOWCASE === 'true';
  const SID = secure ? '__Host-sid' : 'sid';
  const OAUTH = secure ? '__Host-oauth' : 'oauth';
  const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
  const providers = injected || buildProviders(env, baseUrl);
  const passwords = createPasswords(vault);
  const pwned = env.HIBP_CHECK === 'false' ? async () => false : isPwnedPassword;

  // Par compte et par adresse IP : un tiers ne bloque pas le client en se trompant à sa place.
  const loginThrottle = createThrottle({ windowMs: 15 * MINUTE, max: 10 });
  // Plafond global par compte, contre les essais répartis sur de nombreuses adresses.
  const accountThrottle = createThrottle({ windowMs: 15 * MINUTE, max: 50 });
  const mailThrottle = createThrottle({ windowMs: HOUR, max: 5 });
  // Quota distinct : des inscriptions répétées n'empêchent pas la réinitialisation.
  const resetThrottle = createThrottle({ windowMs: HOUR, max: 5 });

  const sql = (s) => db.prepare(s);
  const q = {
    userById: sql('SELECT * FROM users WHERE id = ?'),
    userByEmail: sql('SELECT * FROM users WHERE email_idx = ?'),
    userByName: sql('SELECT id FROM users WHERE username = ?'),
    reserved: sql('SELECT 1 FROM reservations WHERE username = ? AND expires_at > ?'),
    reserve: sql('INSERT OR REPLACE INTO reservations (username, expires_at) VALUES (?, ?)'),
    insertUser: sql('INSERT INTO users (email_idx, email_enc, email_verified, password_hash, username, profile_enc, terms_accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    delUser: sql('DELETE FROM users WHERE id = ?'),
    setVerified: sql('UPDATE users SET email_verified = 1 WHERE id = ?'),
    setTerms: sql('UPDATE users SET terms_accepted_at = ? WHERE id = ?'),
    setPassword: sql('UPDATE users SET password_hash = ? WHERE id = ?'),
    setProfile: sql('UPDATE users SET username = ?, profile_enc = ? WHERE id = ?'),
    identity: sql('SELECT user_id FROM identities WHERE provider = ? AND subject_idx = ?'),
    identitiesOf: sql('SELECT provider FROM identities WHERE user_id = ?'),
    addIdentity: sql('INSERT INTO identities (provider, subject_idx, user_id) VALUES (?, ?, ?)'),
    delIdentity: sql('DELETE FROM identities WHERE user_id = ? AND provider = ?'),
    delIdentities: sql('DELETE FROM identities WHERE user_id = ?'),
    delPasskeys: sql('DELETE FROM passkeys WHERE user_id = ?'),
    putToken: sql('INSERT INTO tokens (hash, user_id, type, expires_at) VALUES (?, ?, ?, ?)'),
    dropTokens: sql('DELETE FROM tokens WHERE user_id = ? AND type = ?'),
    getToken: sql('SELECT * FROM tokens WHERE hash = ? AND type = ? AND expires_at > ?'),
    delToken: sql('DELETE FROM tokens WHERE hash = ?'),
    putSession: sql('INSERT INTO sessions (hash, user_id, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)'),
    getSession: sql('SELECT * FROM sessions WHERE hash = ? AND expires_at > ? AND last_seen > ?'),
    touchSession: sql('UPDATE sessions SET last_seen = ? WHERE hash = ?'),
    delSession: sql('DELETE FROM sessions WHERE hash = ?'),
    delSessionsOf: sql('DELETE FROM sessions WHERE user_id = ?'),
    putEmailChange: sql('INSERT OR REPLACE INTO email_changes (user_id, hash, email_enc, expires_at) VALUES (?, ?, ?, ?)'),
    emailChange: sql('SELECT * FROM email_changes WHERE hash = ? AND expires_at > ?'),
    takeEmailChange: sql('DELETE FROM email_changes WHERE hash = ? AND expires_at > ? RETURNING *'),
    dropEmailChange: sql('DELETE FROM email_changes WHERE user_id = ?'),
    setEmail: sql('UPDATE users SET email_idx = ?, email_enc = ?, profile_enc = ?, email_verified = 1 WHERE id = ?'),
    putState: sql('INSERT INTO oauth_states (hash, provider, verifier, link_user_id, expires_at) VALUES (?, ?, ?, ?, ?)'),
    takeState: sql('DELETE FROM oauth_states WHERE hash = ? AND provider = ? AND expires_at > ? RETURNING *'),
  };

  setInterval(() => {
    const now = Date.now();
    for (const table of ['tokens', 'sessions', 'oauth_states', 'reservations', 'email_changes']) {
      sql(`DELETE FROM ${table} WHERE expires_at < ?`).run(now);
    }
    sql("DELETE FROM users WHERE email_verified = 0 AND created_at < datetime('now', '-7 days')").run();
  }, HOUR).unref();

  const emailOf = (u) => vault.decrypt(u.email_enc, `email:${u.email_idx}`);
  const profileOf = (u) => JSON.parse(vault.decrypt(u.profile_enc, `profile:${u.email_idx}`));
  const sealProfile = (emailIdx, p) => vault.encrypt(JSON.stringify(p), `profile:${emailIdx}`);
  const nameTaken = (name, selfId) => {
    const u = q.userByName.get(name);
    return (!!u && u.id !== selfId) || !!q.reserved.get(name, Date.now());
  };

  function createUser({ email, verified, passwordHash, username, profile, terms }) {
    const idx = vault.index(email);
    const r = q.insertUser.run(idx, vault.encrypt(email, `email:${idx}`), verified ? 1 : 0, passwordHash, username,
      sealProfile(idx, profile), terms ? new Date().toISOString() : null);
    return Number(r.lastInsertRowid);
  }

  // Envoi en arrière-plan : la durée de réponse ne révèle pas si le compte existe.
  const background = (promise) => promise.catch((e) => console.error('mail error', e.code || e.message));
  const alert = (user, what) => background(mailer.sendSecurityAlert(emailOf(user), what));
  const audit = (event, req, userId) => console.log(JSON.stringify({ at: new Date().toISOString(), event, userId, ip: req.ip }));

  function issueToken(userId, type, ttl) {
    const raw = newToken();
    q.dropTokens.run(userId, type);
    q.putToken.run(sha256(raw), userId, type, Date.now() + ttl);
    return raw;
  }

  const findToken = (raw, type) =>
    (typeof raw === 'string' && raw.length <= 100 && q.getToken.get(sha256(raw), type, Date.now())) || null;

  // Les jetons sont placés dans le fragment (#) : ils n'apparaissent dans aucun log serveur ou proxy.
  const link = (page, token) => `${baseUrl}/${page}#token=${token}`;
  const sendWelcome = (user) =>
    background(mailer.sendWelcome(emailOf(user), user.username, `${baseUrl}/profile.html`));
  const sendVerification = (userId, email, username) =>
    background(mailer.sendVerification(email, username, link('verify.html', issueToken(userId, 'verify', DAY))));

  // Par défaut, une session renouvelée (mot de passe, 2FA) garde le choix d'origine.
  function startSession(req, res, userId,
    remember = !!req.session && req.session.expires_at - req.session.created_at > SHORT_SESSION_TTL) {
    const previous = parseCookies(req.headers.cookie)[SID];
    if (previous) q.delSession.run(sha256(previous));
    const raw = newToken();
    const now = Date.now();
    // Un administrateur ne reste jamais connecté plus de 24 h.
    remember = remember && !isAdmin(q.userById.get(userId));
    q.putSession.run(sha256(raw), userId, now, now, now + (remember ? SESSION_TTL : SHORT_SESSION_TTL));
    res.cookie(SID, raw, remember ? { ...cookie, maxAge: SESSION_TTL } : cookie);
    audit('login', req, userId);
  }

  function currentSession(req) {
    const raw = parseCookies(req.headers.cookie)[SID];
    if (!raw) return null;
    const now = Date.now();
    const session = q.getSession.get(sha256(raw), now, now - SESSION_IDLE);
    if (!session) return null;
    q.touchSession.run(now, session.hash);
    return session;
  }

  const requireSession = (req, res, next) => {
    const session = currentSession(req);
    if (!session) return res.status(401).json({ error: 'Non connecté.' });
    req.session = session;
    req.user = q.userById.get(session.user_id);
    next();
  };

  // Conditions non encore acceptées (inscription via un fournisseur).
  const needsCompletion = (user) => !user.terms_accepted_at;

  const requireAuth = [requireSession, (req, res, next) => {
    if (needsCompletion(req.user)) return res.status(403).json({ error: 'Complétez d’abord votre inscription.', code: 'incomplete' });
    next();
  }];

  // Exigé avant toute action sensible, même avec une session valide (cookie volé).
  async function reauthenticate(req) {
    const user = req.user;
    if (user.password_hash) {
      const key = `reauth:${user.id}`;
      if (loginThrottle.blocked(key)) fail(429, 'Trop de tentatives, réessayez plus tard.');
      if (!(await passwords.verify(String(req.body.password || '').slice(0, 128), user.password_hash))) {
        loginThrottle.hit(key);
        fail(403, 'Mot de passe incorrect.');
      }
      loginThrottle.reset(key);
    } else if (Date.now() - req.session.created_at > RECENT_LOGIN) {
      fail(403, 'Reconnectez-vous puis réessayez (connexion trop ancienne).');
    }
    await mfa.verify(user, req.body);
  }

  async function checkNewPassword(password, ...personal) {
    const err = validatePassword(password, ...personal);
    if (err) fail(400, err);
    if (await pwned(password)) fail(400, 'Ce mot de passe figure dans des fuites de données connues, choisissez-en un autre.');
  }

  function readProfile(b) {
    const profile = {
      firstName: cleanString(b.firstName, 60),
      lastName: cleanString(b.lastName, 60),
    };
    if (!profile.firstName) fail(400, 'Prénom requis.');
    if (!profile.lastName) fail(400, 'Nom requis.');
    return profile;
  }

  const adminList = createAdmins({ db, vault, env, fail });
  const admins = adminList.emails;
  const isAdmin = (u) => !!u.email_verified && admins.has(emailOf(u));
  const mfa = createMfa({ db, vault, mailer, origin, rpID: hostname, fail, background, emailOf });
  const notifications = createNotifications({ db, vault, admins, emailOf, fail });

  // Une session d'administrateur est toujours passée par la double authentification.
  const requireAdmin = [...requireAuth, (req, res, next) => {
    if (!isAdmin(req.user)) return res.status(403).json({ error: 'Accès réservé à l’administrateur.', code: 'forbidden' });
    next();
  }];

  const publicUser = (u) => ({
    isAdmin: isAdmin(u),
    email: emailOf(u),
    emailVerified: !!u.email_verified,
    username: u.username,
    ...profileOf(u),
    createdAt: u.created_at,
    hasPassword: !!u.password_hash,
    mfaMethods: mfa.methods(u),
    passkeys: mfa.passkeysOf(u),
    needsCompletion: needsCompletion(u),
    providers: q.identitiesOf.all(u.id).map((r) => r.provider),
    ...(isAdmin(u) && { notificationEmail: notifications.of(u) }),
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Fonctions retirées de la boutique : leurs listes sont vides et rien ne s'y enregistre.
  const optional = { souhaits: ['/api/wishlist'], reclamations: ['/api/claims', '/api/admin/claims'], suggestions: ['/api/geo'] };
  const removed = String(env.FONCTIONS_RETIREES || '').split(',').flatMap((name) => optional[name.trim()] || []);
  if (removed.length) {
    app.use(removed, (req, res) => (req.method === 'GET' ? res.json([]) : res.status(404).json({ error: 'Introuvable.' })));
  }

  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    // Mode vitrine : ni compte, ni commande, ni administration.
    if (showcase && !PUBLIC_ROUTES.some(([method, path]) => method === req.method && path.test(req.path))) {
      return res.status(404).json({ error: 'Introuvable.' });
    }
    // CSRF : en plus de SameSite=Lax, toute requête modifiante doit venir de notre origine, en JSON.
    // Le webhook de paiement vient de Stripe : il est authentifié par sa signature.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.path !== WEBHOOK_PATH) {
      if (req.headers.origin !== origin) return res.status(403).json({ error: 'Origine refusée.' });
      if (!req.is('application/json')) return res.status(415).json({ error: 'Format non accepté.' });
    }
    next();
  });
  // L'envoi de photos a sa propre limite, lue après le contrôle des droits ; le webhook lit le corps brut.
  const smallBody = express.json({ limit: '10kb' });
  app.use((req, res, next) => (UPLOAD_PATH.test(req.path) || req.path === WEBHOOK_PATH ? next() : smallBody(req, res, next)));
  app.use((req, res, next) => {
    req.body ??= {};
    next();
  });

  const authLimit = rateLimit({ windowMs: 15 * MINUTE, max: 30 });
  const mailLimit = rateLimit({ windowMs: HOUR, max: 10 });

  const orders = mountOrders(app, {
    db, vault, env, payments, mailer, baseUrl, notifications, requireAuth, requireAdmin, isAdmin, emailOf, background, fail,
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/providers', (req, res) => res.json(providers.list()));
  mountGeo(app, { env, requireAuth, fetcher });

  // Texte libre : sauts de ligne conservés, autres caractères de contrôle neutralisés.
  function readMessage(value, min = 10) {
    const message = typeof value === 'string'
      ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim()
      : '';
    if (message.length < min || message.length > 2000) fail(400, `Le message doit contenir entre ${min} et 2000 caractères.`);
    return message;
  }

  // Formulaire de contact : envoyé par e-mail, rien n'est conservé. Aucun accusé à l'adresse saisie (relais de spam).
  const contactTo = env.CONTACT_EMAIL || [...admins][0];
  const contactLimit = rateLimit({ windowMs: HOUR, max: 5 });
  const contactTotal = createThrottle({ windowMs: HOUR, max: 30 });
  app.post('/api/contact', contactLimit, async (req, res) => {
    const b = req.body;
    // Champ piège, invisible pour un visiteur : seuls les robots le remplissent.
    if (b.website) return res.json({ ok: true });
    const name = cleanString(b.name, 80);
    const email = cleanString(b.email, 255);
    const subject = cleanString(b.subject, 120);
    if (!name || !subject) fail(400, 'Indiquez votre nom et le sujet.');
    if (email.length > 254 || !EMAIL_RE.test(email)) fail(400, 'Adresse e-mail invalide.');
    const message = readMessage(b.message);
    if (!contactTo || !contactTotal.hit('all')) fail(503, 'Formulaire momentanément indisponible, écrivez-nous par e-mail.');
    try {
      await mailer.sendContact(contactTo, { name, email, subject, message });
    } catch (e) {
      console.error('mail error', e.code || e.message);
      fail(502, 'Envoi impossible pour le moment, réessayez plus tard.');
    }
    res.json({ ok: true });
  });

  const claims = mountClaims(app, {
    db, vault, mailer, baseUrl, contactTo, notifications, requireAuth, requireAdmin, orders, emailOf, readMessage, background, fail,
  });

  notifications.mount(app, { mailLimit, authLimit, requireAdmin, reauthenticate, mailer, link, background, alert, audit });
  adminList.mount(app, {
    limit: authLimit, requireAdmin, reauthenticate, emailOf, mailer, background, notifications, audit,
    onPromote: async (userId) => {
      q.delSessionsOf.run(userId);
      await orders.cancelPending(userId).catch((e) => console.error('order cancel', userId, e.message));
    },
  });

  app.post('/api/register', authLimit, async (req, res) => {
    const b = req.body;
    const email = cleanString(b.email, 255).toLowerCase();
    const username = cleanString(b.username, 31);
    if (email.length > 254 || !EMAIL_RE.test(email)) fail(400, 'Adresse e-mail invalide.');
    if (!USERNAME_RE.test(username)) fail(400, 'Nom de profil invalide (3 à 30 caractères : lettres, chiffres, _ . -).');
    const profile = readProfile(b);
    if (b.acceptTerms !== true) fail(400, 'Vous devez accepter les conditions d’utilisation.');
    await checkNewPassword(b.password, email.split('@')[0], username);
    const passwordHash = await passwords.hash(b.password);

    // Aucun await jusqu'à l'insertion : pas de concurrence possible.
    const existing = q.userByEmail.get(vault.index(email));
    if (nameTaken(username, existing && !existing.email_verified ? existing.id : undefined)) {
      fail(409, 'Ce nom de profil est déjà pris.');
    }
    const allowed = mailThrottle.hit(vault.index(email));
    if (!existing?.email_verified && allowed) {
      // Une inscription jamais confirmée est remplacée : personne ne peut « squatter » une adresse.
      if (existing) q.delUser.run(existing.id);
      sendVerification(createUser({ email, passwordHash, username, profile, terms: true }), email, username);
    } else {
      // Sans compte créé, le nom est tout de même retenu : même comportement visible (anti-énumération).
      if (!q.userByName.get(username)) q.reserve.run(username, Date.now() + 7 * DAY);
      if (existing?.email_verified && allowed) background(mailer.sendAlreadyRegistered(email, `${baseUrl}/login.html`));
    }
    res.status(201).json({ ok: true, message: 'Demande enregistrée. Consultez votre boîte mail pour continuer.' });
  });

  // Le mot de passe est redemandé : un tiers ayant inscrit votre adresse ne peut pas faire activer « son » compte.
  app.post('/api/verify', authLimit, async (req, res) => {
    const t = findToken(req.body.token, 'verify');
    if (!t) fail(400, 'Lien invalide ou expiré.');
    const user = q.userById.get(t.user_id);
    if (!(await passwords.verify(String(req.body.password || '').slice(0, 128), user.password_hash))) {
      fail(403, 'Mot de passe incorrect.');
    }
    // Le compte a pu être remplacé pendant le calcul du hash.
    if (!q.delToken.run(t.hash).changes) fail(400, 'Lien invalide ou expiré.');
    q.setVerified.run(user.id);
    sendWelcome(user);
    res.json({ ok: true });
  });

  app.post('/api/resend-verification', mailLimit, (req, res) => {
    const u = findLogin(req.body.email).user;
    if (u && !u.email_verified && mailThrottle.hit(u.email_idx)) sendVerification(u.id, emailOf(u), u.username);
    res.json({ ok: true, message: 'Si un compte non vérifié existe, un e-mail vient d’être envoyé.' });
  });

  // « email » contient une adresse ou un nom de profil (qui ne peut pas contenir « @ »).
  function findLogin(value) {
    const login = cleanString(value, 254);
    if (login.includes('@')) {
      const key = vault.index(login);
      return { key, user: q.userByEmail.get(key) };
    }
    const id = q.userByName.get(login)?.id;
    // Compteur distinct de celui de l'adresse : un blocage ne révèle pas quel e-mail va avec quel nom.
    return { key: `name:${login.toLowerCase()}`, user: id && q.userById.get(id) };
  }

  app.post('/api/login', authLimit, async (req, res) => {
    const { key, user: u } = findLogin(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password.slice(0, 128) : '';
    const source = `${key}|${ipKey(req.ip)}`;
    if (loginThrottle.blocked(source) || accountThrottle.blocked(key)) fail(429, 'Trop de tentatives, réessayez plus tard.');
    // Compté avant le calcul du hash : des requêtes parallèles ne contournent pas la limite.
    loginThrottle.hit(source);
    accountThrottle.hit(key);
    if (!(await passwords.verify(password, u?.password_hash))) {
      audit('login_failed', req, u?.id);
      fail(401, 'Identifiant ou mot de passe incorrect.');
    }
    if (!u.email_verified) fail(403, 'Adresse e-mail non confirmée.', 'unverified');
    loginThrottle.reset(source);
    accountThrottle.reset(key);
    res.json({ mfaRequired: true, mfaToken: issueToken(u.id, 'mfa', 10 * MINUTE) });
  });

  app.post('/api/login/2fa', authLimit, async (req, res) => {
    const t = findToken(req.body.mfaToken, 'mfa');
    if (!t) fail(400, 'Session expirée, reconnectez-vous.');
    await mfa.verify(q.userById.get(t.user_id), req.body);
    if (!q.delToken.run(t.hash).changes) fail(400, 'Session expirée, reconnectez-vous.');
    startSession(req, res, t.user_id, req.body.remember === true);
    res.json({ ok: true });
  });

  app.post('/api/logout', (req, res) => {
    const raw = parseCookies(req.headers.cookie)[SID];
    if (raw) q.delSession.run(sha256(raw));
    res.clearCookie(SID, cookie);
    res.json({ ok: true });
  });

  app.post('/api/logout-all', requireSession, (req, res) => {
    q.delSessionsOf.run(req.user.id);
    res.clearCookie(SID, cookie);
    res.json({ ok: true });
  });

  app.post('/api/forgot', mailLimit, (req, res) => {
    const u = q.userByEmail.get(vault.index(cleanString(req.body.email, 254)));
    if (u && resetThrottle.hit(u.email_idx)) {
      background(mailer.sendReset(emailOf(u), link('reset.html', issueToken(u.id, 'reset', HOUR))));
    }
    res.json({ ok: true, message: 'Si un compte existe pour cet e-mail, un lien de réinitialisation vient d’être envoyé.' });
  });

  app.post('/api/reset', authLimit, async (req, res) => {
    const found = findToken(req.body.token, 'reset');
    if (!found) fail(400, 'Lien invalide ou expiré.');
    const before = q.userById.get(found.user_id);
    await checkNewPassword(req.body.password, emailOf(before).split('@')[0], before.username);
    const hash = await passwords.hash(req.body.password);
    if (!q.delToken.run(found.hash).changes) fail(400, 'Lien invalide ou expiré.');
    // Récupération du compte : les autres moyens de connexion, peut-être ajoutés par un intrus, sont retirés.
    q.delIdentities.run(before.id);
    q.delPasskeys.run(before.id);
    q.setPassword.run(hash, before.id);
    q.setVerified.run(before.id);
    q.delSessionsOf.run(before.id);
    for (const type of ['mfa', 'otp', 'wa']) q.dropTokens.run(before.id, type);
    q.dropEmailChange.run(before.id);
    notifications.cancel(before.id);
    for (const key of [before.email_idx, `name:${before.username.toLowerCase()}`]) {
      loginThrottle.reset(key);
      accountThrottle.reset(key);
    }
    audit('password_reset', req, before.id);
    alert(before, 'Votre mot de passe a été réinitialisé. Les comptes liés et clés d’accès ont été retirés.');
    // La réinitialisation confirme aussi une inscription restée en attente.
    if (!before.email_verified) sendWelcome(before);
    res.json({ ok: true });
  });

  app.get('/api/me', requireSession, (req, res) => res.json(publicUser(req.user)));

  app.post('/api/me/complete', authLimit, requireSession, (req, res) => {
    const u = req.user;
    if (!needsCompletion(u)) fail(409, 'Inscription déjà complète.');
    if (req.body.acceptTerms !== true) fail(400, 'Vous devez accepter les conditions d’utilisation.');
    q.setTerms.run(new Date().toISOString(), u.id);
    sendWelcome(u);
    res.json(publicUser(q.userById.get(u.id)));
  });

  app.patch('/api/me', requireAuth, (req, res) => {
    const u = req.user;
    const merged = { username: u.username, ...profileOf(u), ...req.body };
    const username = cleanString(merged.username, 31);
    if (!USERNAME_RE.test(username)) fail(400, 'Nom de profil invalide.');
    if (nameTaken(username, u.id)) fail(409, 'Ce nom de profil est déjà pris.');
    const profile = readProfile(merged);
    q.setProfile.run(username, sealProfile(u.email_idx, profile), u.id);
    res.json(publicUser(q.userById.get(u.id)));
  });

  app.delete('/api/me', authLimit, requireSession, async (req, res) => {
    await reauthenticate(req);
    await orders.cancelPending(req.user.id);
    q.delUser.run(req.user.id);
    audit('account_deleted', req, req.user.id);
    res.clearCookie(SID, cookie);
    res.json({ ok: true });
  });

  // La nouvelle adresse ne remplace l'ancienne qu'après un clic sur le lien qu'elle reçoit.
  app.post('/api/me/email', mailLimit, requireAuth, async (req, res) => {
    const u = req.user;
    const email = cleanString(req.body.email, 255).toLowerCase();
    if (email.length > 254 || !EMAIL_RE.test(email)) fail(400, 'Adresse e-mail invalide.');
    if (email === emailOf(u)) fail(400, 'C’est déjà votre adresse.');
    await reauthenticate(req);
    const taken = q.userByEmail.get(vault.index(email));
    // Même réponse si l'adresse appartient à un autre compte (anti-énumération).
    if (!taken?.email_verified && mailThrottle.hit(vault.index(email))) {
      const raw = newToken();
      q.putEmailChange.run(u.id, sha256(raw), vault.encrypt(email, `email-change:${u.id}`), Date.now() + HOUR);
      background(mailer.sendEmailChange(email, link('email.html', raw)));
    }
    alert(u, 'Un changement de l’adresse e-mail de votre compte a été demandé.');
    res.json({ ok: true, message: 'Un lien de confirmation a été envoyé à la nouvelle adresse (valable 1 h).' });
  });

  // Le destinataire du lien doit aussi prouver que le compte est le sien (mot de passe, sinon session) :
  // un tiers ne peut pas faire adopter « son » compte par le propriétaire de la nouvelle adresse.
  app.post('/api/email/confirm', authLimit, async (req, res) => {
    const raw = typeof req.body.token === 'string' ? req.body.token.slice(0, 100) : '';
    const pending = q.emailChange.get(sha256(raw), Date.now()) || fail(400, 'Lien invalide ou expiré.');
    const user = q.userById.get(pending.user_id);
    if (user.password_hash) {
      const key = `reauth:${user.id}`;
      if (loginThrottle.blocked(key)) fail(429, 'Trop de tentatives, réessayez plus tard.');
      loginThrottle.hit(key);
      if (!(await passwords.verify(String(req.body.password || '').slice(0, 128), user.password_hash))) {
        fail(403, 'Mot de passe incorrect.');
      }
      loginThrottle.reset(key);
    } else if (currentSession(req)?.user_id !== user.id) {
      fail(403, 'Connectez-vous à votre compte puis rouvrez ce lien.');
    }
    const change = q.takeEmailChange.get(sha256(raw), Date.now()) || fail(400, 'Lien invalide ou expiré.');
    const email = vault.decrypt(change.email_enc, `email-change:${user.id}`);
    const idx = vault.index(email);
    const taken = q.userByEmail.get(idx);
    if (taken?.email_verified) fail(409, 'Cette adresse ne peut pas être utilisée.');
    if (taken) q.delUser.run(taken.id);
    const previous = emailOf(user);
    // Le profil est chiffré en lien avec l'adresse : il est rechiffré avec la nouvelle.
    q.setEmail.run(idx, vault.encrypt(email, `email:${idx}`), sealProfile(idx, profileOf(user)), user.id);
    q.delSessionsOf.run(user.id);
    for (const type of ['verify', 'reset', 'mfa', 'otp', 'wa']) q.dropTokens.run(user.id, type);
    audit('email_changed', req, user.id);
    background(mailer.sendSecurityAlert(previous, 'L’adresse e-mail de votre compte a été remplacée.'));
    res.clearCookie(SID, cookie);
    res.json({ ok: true });
  });

  mountAccount(app, { db, vault, requireAuth, publicUser, orders, claims, fail });

  app.post('/api/me/password', authLimit, requireAuth, async (req, res) => {
    if (!req.user.password_hash) fail(400, 'Utilisez « Mot de passe oublié » pour définir un mot de passe.');
    await checkNewPassword(req.body.newPassword, emailOf(req.user).split('@')[0], req.user.username);
    await reauthenticate(req);
    q.setPassword.run(await passwords.hash(req.body.newPassword), req.user.id);
    q.delSessionsOf.run(req.user.id);
    for (const type of ['reset', 'mfa', 'otp', 'wa']) q.dropTokens.run(req.user.id, type);
    q.dropEmailChange.run(req.user.id);
    notifications.cancel(req.user.id);
    startSession(req, res, req.user.id);
    alert(req.user, 'Votre mot de passe a été modifié.');
    res.json({ ok: true });
  });

  mfa.mount(app, {
    authLimit, requireSession, requireAuth, reauthenticate, findToken, startSession, alert,
    endSessions: (userId) => q.delSessionsOf.run(userId),
  });

  app.delete('/api/me/identities/:provider', authLimit, requireAuth, async (req, res) => {
    if (!req.user.password_hash) fail(400, 'Définissez d’abord un mot de passe.');
    await reauthenticate(req);
    q.delIdentity.run(req.user.id, req.params.provider);
    res.json({ ok: true });
  });

  // ---- OAuth ----
  function beginOauth(res, name, linkUserId = null, remember = false) {
    // Le choix voyage dans le state : il est ainsi lié au cookie et non modifiable au retour.
    const state = (remember ? 'r.' : '') + newToken();
    const verifier = newToken();
    q.putState.run(sha256(state), name, verifier, linkUserId, Date.now() + 10 * MINUTE);
    res.cookie(OAUTH, state, { ...cookie, maxAge: 10 * MINUTE });
    return providers.authorizeUrl(name, state, verifier);
  }

  app.get('/api/oauth/:provider/start', authLimit, (req, res) => {
    const name = req.params.provider;
    if (!providers.has(name)) return res.redirect('/login.html?error=provider');
    res.redirect(beginOauth(res, name, null, req.query.remember === '1'));
  });

  app.post('/api/oauth/:provider/link', authLimit, requireAuth, async (req, res) => {
    const name = req.params.provider;
    if (!providers.has(name)) fail(404, 'Fournisseur non disponible.');
    await reauthenticate(req);
    res.json({ url: beginOauth(res, name, req.user.id) });
  });

  app.get('/api/oauth/:provider/callback', authLimit, async (req, res) => {
    const name = req.params.provider;
    const state = parseCookies(req.headers.cookie)[OAUTH];
    res.clearCookie(OAUTH, cookie);
    const back = (e) => res.redirect(`/login.html?error=${e}`);

    if (!providers.has(name) || typeof req.query.code !== 'string') return back('oauth');
    if (!state || req.query.state !== state) return back('oauth');
    const pending = q.takeState.get(sha256(state), name, Date.now());
    if (!pending) return back('oauth');

    try {
      const p = await providers.exchange(name, req.query.code, pending.verifier);
      if (!p.id) return back('oauth');
      const subject = vault.index(`${name}:${p.id}`);
      const known = q.identity.get(name, subject);

      if (pending.link_user_id) {
        if (currentSession(req)?.user_id !== pending.link_user_id || known) return back('link');
        q.addIdentity.run(name, subject, pending.link_user_id);
        alert(q.userById.get(pending.link_user_id), `Un compte ${name} a été lié à votre compte.`);
        return res.redirect('/profile.html');
      }

      let userId = known?.user_id;
      if (!userId) {
        const email = cleanString(p.email, 254).toLowerCase();
        if (!p.emailVerified || !EMAIL_RE.test(email)) return back('noemail');
        const existing = q.userByEmail.get(vault.index(email));
        if (existing?.email_verified) {
          // Liaison automatique seulement si le fournisseur fait autorité sur l'adresse.
          if (!p.authoritative) return back('exists');
          q.addIdentity.run(name, subject, existing.id);
          alert(existing, `Un compte ${name} a été lié à votre compte.`);
          userId = existing.id;
        } else {
          if (existing) q.delUser.run(existing.id);

          const base = (p.name || email.split('@')[0]).normalize('NFD').replace(/[^a-zA-Z0-9_.-]+/g, '').slice(0, 20);
          let username = base.length >= 3 ? base : `user${base}`;
          while (nameTaken(username)) username = `${base || 'user'}${randomBytes(3).toString('hex')}`;
          const [first, ...rest] = (p.name || '').split(' ');
          userId = createUser({
            email, verified: true, passwordHash: null, username,
            profile: {
              firstName: cleanString(p.given || first, 60), lastName: cleanString(p.family || rest.join(' '), 60),
            },
          });
          q.addIdentity.run(name, subject, userId);
        }
      }

      const remember = state.startsWith('r.');
      // Le fournisseur a déjà authentifié le client ; l'administrateur doit en plus passer par notre second facteur.
      if (isAdmin(q.userById.get(userId))) {
        const token = issueToken(userId, 'mfa', 10 * MINUTE);
        return res.redirect(`/login.html#mfa=${token}${remember ? '&remember=1' : ''}`);
      }
      startSession(req, res, userId, remember);
      res.redirect('/profile.html');
    } catch (e) {
      console.error('oauth error', name, e.message);
      back('oauth');
    }
  });

  orders.routes();
  const mediaDir = env.CATALOG_DIR ? join(env.CATALOG_DIR, 'media')
    : env.MEDIA_DIR || join(dirname(env.DB_PATH || './data/maboutique.db'), 'uploads');
  mountShop(app, {
    db, env, fail, requireAdmin, mediaDir,
    uploadLimit: rateLimit({ windowMs: 15 * MINUTE, max: 100 }),
  });
  if (env.CATALOG_DIR) app.locals.reloadCatalogue = followCatalogue(db, env.CATALOG_DIR);

  app.get('/api/admin/publish', requireAdmin, (req, res) => res.json(env.PUBLISH_DIR
    ? { enabled: true, ...publicationState(db, env.PUBLISH_DIR) }
    : { enabled: false, ids: [], changed: [] }));
  const publication = (event, change) => (req, res) => {
    if (!env.PUBLISH_DIR) fail(404, 'Publication non configurée.');
    const id = /^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0;
    change(id);
    audit(event, req, req.user.id);
    res.json({ ok: true });
  };
  app.post('/api/admin/publish/:id', requireAdmin, publication('product_published', (id) => {
    if (!publishProduct(db, mediaDir, env.PUBLISH_DIR, id)) fail(404, 'Produit introuvable.');
  }));
  app.delete('/api/admin/publish/:id', requireAdmin, publication('product_unpublished',
    (id) => unpublishProduct(mediaDir, env.PUBLISH_DIR, id)));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Introuvable.' }));
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Requête invalide.' });
    console.error(err);
    res.status(500).json({ error: 'Erreur interne.' });
  });

  return app;
}

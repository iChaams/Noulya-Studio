// Double authentification (connexion par mot de passe, administrateur) : code par e-mail, clés d'accès (WebAuthn) en option.
import { randomInt } from 'node:crypto';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { sha256, createThrottle } from './security.js';

const MINUTE = 60_000;
const MAX_PASSKEYS = 10;

export function createMfa({ db, vault, mailer, origin, rpID, fail, background, emailOf }) {
  const sql = (s) => db.prepare(s);
  const q = {
    userById: sql('SELECT * FROM users WHERE id = ?'),
    passkeys: sql('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at'),
    passkey: sql('SELECT * FROM passkeys WHERE id = ? AND user_id = ?'),
    addPasskey: sql('INSERT INTO passkeys (id, user_id, public_key, counter, transports) VALUES (?, ?, ?, ?, ?)'),
    passkeyCounter: sql('UPDATE passkeys SET counter = ? WHERE id = ?'),
    delPasskey: sql('DELETE FROM passkeys WHERE id = ? AND user_id = ?'),
    putToken: sql('INSERT OR REPLACE INTO tokens (hash, user_id, type, expires_at) VALUES (?, ?, ?, ?)'),
    dropTokens: sql('DELETE FROM tokens WHERE user_id = ? AND type = ?'),
    takeToken: sql('DELETE FROM tokens WHERE hash = ? AND user_id = ? AND type = ? AND expires_at > ?'),
    liveToken: sql('SELECT 1 FROM tokens WHERE user_id = ? AND type = ? AND expires_at > ?'),
  };

  const codeThrottle = createThrottle({ windowMs: 15 * MINUTE, max: 6 });
  const sendThrottle = createThrottle({ windowMs: 15 * MINUTE, max: 5 });

  const methods = (u) => (q.passkeys.all(u.id).length ? ['passkey', 'email'] : ['email']);

  function storeToken(userId, type, hash, ttl) {
    q.dropTokens.run(userId, type);
    q.putToken.run(hash, userId, type, Date.now() + ttl);
  }
  const takeToken = (userId, type, hash) => q.takeToken.run(hash, userId, type, Date.now()).changes > 0;

  // HMAC : un code à 6 chiffres ne doit pas être retrouvable à partir d'une copie de la base.
  const codeHash = (userId, type, code) => vault.index(`${type}:${userId}:${code}`);

  // Sans demande explicite (resend), un code encore valable n'est pas remplacé. Renvoie true si un code part.
  function sendCode(u, resend = true) {
    const pending = !!q.liveToken.get(u.id, 'otp', Date.now());
    if (pending && !resend) return false;
    if (!sendThrottle.hit(String(u.id))) {
      fail(429, pending
        ? 'Trop de codes demandés : saisissez le dernier reçu, ou réessayez dans 15 minutes.'
        : 'Trop de codes demandés, réessayez dans 15 minutes.');
    }
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    storeToken(u.id, 'otp', codeHash(u.id, 'otp', code), 10 * MINUTE);
    background(mailer.sendLoginCode(emailOf(u), code));
    return true;
  }

  const takeChallenge = (userId, type) => (challenge) => takeToken(userId, type, sha256(challenge));
  const descriptor = (p) => ({ id: p.id, transports: JSON.parse(p.transports) });

  async function assertionOptions(u) {
    const options = await generateAuthenticationOptions({
      rpID, userVerification: 'required', allowCredentials: q.passkeys.all(u.id).map(descriptor),
    });
    storeToken(u.id, 'wa', sha256(options.challenge), 5 * MINUTE);
    return options;
  }

  async function verifyPasskey(u, response) {
    const p = typeof response?.id === 'string' && q.passkey.get(response.id, u.id);
    if (!p) return false;
    try {
      const r = await verifyAuthenticationResponse({
        response,
        expectedChallenge: takeChallenge(u.id, 'wa'),
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: { ...descriptor(p), publicKey: p.public_key, counter: p.counter },
      });
      if (r.verified) q.passkeyCounter.run(r.authenticationInfo.newCounter, p.id);
      return r.verified;
    } catch {
      return false;
    }
  }

  const verifyCode = (u, code) =>
    typeof code === 'string' && takeToken(u.id, 'otp', codeHash(u.id, 'otp', code.trim()));

  // Accepte une clé d'accès ou le code reçu par e-mail.
  async function verify(user, { code, passkey }) {
    const key = `2fa:${user.id}`;
    if (codeThrottle.blocked(key)) fail(429, 'Trop de tentatives, réessayez plus tard.');
    // Compté avant la vérification : des requêtes parallèles ne contournent pas la limite.
    codeThrottle.hit(key);
    const u = q.userById.get(user.id);
    const ok = passkey ? await verifyPasskey(u, passkey) : verifyCode(u, code);
    if (!ok) fail(401, passkey ? 'Clé d’accès refusée.' : 'Code de vérification incorrect.', '2fa');
    codeThrottle.reset(key);
  }

  function mount(app, { authLimit, requireSession, requireAuth, reauthenticate, findToken, startSession, endSessions, alert }) {
    // ---- Deuxième étape de la connexion ----
    const pendingUser = (req, method) => {
      const t = findToken(req.body.mfaToken, 'mfa');
      if (!t) fail(400, 'Session expirée, reconnectez-vous.');
      const u = q.userById.get(t.user_id);
      if (method && !methods(u).includes(method)) fail(400, 'Méthode non disponible.');
      return u;
    };

    app.post('/api/login/2fa/options', authLimit, (req, res) => res.json({ methods: methods(pendingUser(req)) }));
    app.post('/api/login/2fa/email', authLimit, (req, res) => {
      res.json({ ok: true, sent: sendCode(pendingUser(req), req.body.resend !== false) });
    });
    app.post('/api/login/2fa/passkey', authLimit, async (req, res) => {
      res.json(await assertionOptions(pendingUser(req, 'passkey')));
    });

    // ---- Preuve demandée avant une action sensible ----
    app.post('/api/me/2fa/email-code', authLimit, requireSession, (req, res) => {
      res.json({ ok: true, sent: sendCode(req.user, req.body.resend !== false) });
    });
    app.post('/api/me/2fa/passkey', authLimit, requireSession, async (req, res) => {
      if (!methods(req.user).includes('passkey')) fail(400, 'Méthode non disponible.');
      res.json(await assertionOptions(req.user));
    });

    // ---- Clés d'accès ----
    app.post('/api/me/passkeys/setup', authLimit, requireAuth, async (req, res) => {
      await reauthenticate(req);
      const existing = q.passkeys.all(req.user.id);
      if (existing.length >= MAX_PASSKEYS) fail(409, 'Nombre maximal de clés atteint.');
      const options = await generateRegistrationOptions({
        rpName: 'Maboutique',
        rpID,
        userID: new TextEncoder().encode(String(req.user.id)),
        userName: emailOf(req.user),
        userDisplayName: req.user.username,
        attestationType: 'none',
        excludeCredentials: existing.map(descriptor),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      });
      storeToken(req.user.id, 'wareg', sha256(options.challenge), 5 * MINUTE);
      res.json(options);
    });

    app.post('/api/me/passkeys', authLimit, requireAuth, async (req, res) => {
      let info;
      try {
        const r = await verifyRegistrationResponse({
          response: req.body.response,
          expectedChallenge: takeChallenge(req.user.id, 'wareg'),
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
        info = r.verified && r.registrationInfo;
      } catch { /* réponse invalide */ }
      if (!info) fail(400, 'Enregistrement de la clé refusé, recommencez.');
      const { id, publicKey, counter, transports } = info.credential;
      if (q.passkey.get(id, req.user.id)) fail(409, 'Cette clé est déjà enregistrée.');
      q.addPasskey.run(id, req.user.id, publicKey, counter, JSON.stringify(transports || []));
      // Nouvelle méthode de connexion : les autres sessions sont fermées.
      endSessions(req.user.id);
      startSession(req, res, req.user.id);
      alert(req.user, 'Une clé d’accès a été ajoutée à votre compte.');
      res.json({ ok: true });
    });

    app.delete('/api/me/passkeys/:id', authLimit, requireAuth, async (req, res) => {
      await reauthenticate(req);
      if (!q.delPasskey.run(req.params.id, req.user.id).changes) fail(404, 'Clé introuvable.');
      alert(req.user, 'Une clé d’accès a été supprimée de votre compte.');
      res.json({ ok: true });
    });
  }

  return {
    methods, verify, mount,
    passkeysOf: (u) => q.passkeys.all(u.id).map((p) => ({ id: p.id, createdAt: p.created_at })),
  };
}

// Avis de commandes et de réclamations : une adresse par compte administrateur, distincte de la connexion.
import { newToken, sha256, cleanString, EMAIL_RE } from './security.js';

const HOUR = 3_600_000;

export function createNotifications({ db, vault, admins, emailOf, fail }) {
  const sql = (s) => db.prepare(s);
  const q = {
    userByEmail: sql('SELECT * FROM users WHERE email_idx = ? AND email_verified = 1'),
    get: sql('SELECT email_enc FROM notify_emails WHERE user_id = ?'),
    request: sql(`INSERT INTO notify_emails (user_id, pending_enc, hash, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET pending_enc = excluded.pending_enc, hash = excluded.hash, expires_at = excluded.expires_at`),
    confirm: sql(`UPDATE notify_emails SET email_enc = pending_enc, pending_enc = NULL, hash = NULL, expires_at = NULL
      WHERE hash = ? AND expires_at > ? RETURNING user_id`),
    cancel: sql('UPDATE notify_emails SET pending_enc = NULL, hash = NULL, expires_at = NULL WHERE user_id = ?'),
    remove: sql('DELETE FROM notify_emails WHERE user_id = ?'),
  };
  // Même contexte pour la demande et la valeur confirmée : la confirmation recopie le texte chiffré.
  const context = (userId) => `notify-email:${userId}`;

  const of = (u) => {
    const enc = q.get.get(u.id)?.email_enc;
    return enc ? vault.decrypt(enc, context(u.id)) : emailOf(u);
  };

  // Une adresse sans compte confirmé n'est pas encore administrateur : elle ne reçoit rien,
  // sauf si aucun compte n'existe (aucune commande ne doit passer inaperçue).
  const recipients = () => {
    const accounts = [...admins].map((email) => q.userByEmail.get(vault.index(email))).filter(Boolean);
    return [...new Set(accounts.length ? accounts.map(of) : admins)];
  };

  function mount(app, { mailLimit, authLimit, requireAdmin, reauthenticate, mailer, link, background, alert, audit }) {
    app.post('/api/me/notification-email', mailLimit, requireAdmin, async (req, res) => {
      const u = req.user;
      const email = cleanString(req.body.email, 255).toLowerCase();
      if (email.length > 254 || !EMAIL_RE.test(email)) fail(400, 'Adresse e-mail invalide.');
      await reauthenticate(req);
      // Revenir à l'adresse du compte ne demande pas de confirmation.
      if (email === emailOf(u)) {
        q.remove.run(u.id);
        audit('notification_email_reset', req, u.id);
        return res.json({ ok: true, message: 'Les notifications arrivent sur l’adresse du compte.' });
      }
      const raw = newToken();
      q.request.run(u.id, vault.encrypt(email, context(u.id)), sha256(raw), Date.now() + HOUR);
      background(mailer.sendNotificationConfirm(email, `${link('email.html', raw)}&notify=1`));
      alert(u, 'Un changement de l’adresse de notification de votre boutique a été demandé.');
      res.json({ ok: true, message: 'Un lien de confirmation a été envoyé à cette adresse (valable 1 h).' });
    });

    app.post('/api/notification-email/confirm', authLimit, (req, res) => {
      const raw = typeof req.body.token === 'string' ? req.body.token.slice(0, 100) : '';
      const row = q.confirm.get(sha256(raw), Date.now()) || fail(400, 'Lien invalide ou expiré.');
      audit('notification_email_changed', req, row.user_id);
      res.json({ ok: true });
    });
  }

  return { of, recipients, mount, cancel: (userId) => q.cancel.run(userId) };
}

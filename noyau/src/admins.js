// Administrateurs : ceux de ADMIN_EMAILS (permanents) et ceux déclarés depuis le site.
import { cleanString, EMAIL_RE } from './security.js';

export function createAdmins({ db, vault, env, fail }) {
  const sql = (s) => db.prepare(s);
  const q = {
    all: sql('SELECT email_idx, email_enc FROM admin_emails ORDER BY created_at'),
    add: sql('INSERT INTO admin_emails (email_idx, email_enc, created_at) VALUES (?, ?, ?)'),
    remove: sql('DELETE FROM admin_emails WHERE email_idx = ?'),
    user: sql('SELECT * FROM users WHERE email_idx = ? AND email_verified = 1'),
    delNotify: sql('DELETE FROM notify_emails WHERE user_id = ?'),
  };
  const decrypt = (row) => vault.decrypt(row.email_enc, `admin:${row.email_idx}`);
  const fixed = new Set((env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
  // Partagé avec le contrôle des droits et les notifications : les changements sont immédiats.
  const emails = new Set([...fixed, ...q.all.all().map(decrypt)]);

  const list = () => [...emails].map((email) => ({
    id: vault.index(email), email, fixed: fixed.has(email), account: !!q.user.get(vault.index(email)),
  }));

  function mount(app, { limit, requireAdmin, reauthenticate, emailOf, onPromote, mailer, background, notifications, audit }) {
    const warn = (to, what) => background(mailer.sendSecurityAlert(to, what));

    app.get('/api/admin/admins', requireAdmin, (req, res) => res.json(list()));

    app.post('/api/admin/admins', limit, requireAdmin, async (req, res) => {
      const email = cleanString(req.body.email, 255).toLowerCase();
      if (email.length > 254 || !EMAIL_RE.test(email)) fail(400, 'Adresse e-mail invalide.');
      await reauthenticate(req);
      if (emails.has(email)) fail(409, 'Cette adresse est déjà administrateur.');
      const id = vault.index(email);
      const before = notifications.recipients();
      q.add.run(id, vault.encrypt(email, `admin:${id}`), Date.now());
      emails.add(email);
      // Un compte existant doit se reconnecter avec la double authentification.
      const user = q.user.get(id);
      if (user) await onPromote(user.id);
      for (const to of before) warn(to, `${emailOf(req.user)} a ajouté l’administrateur ${email} à la boutique.`);
      warn(email, 'Votre adresse est désormais administrateur de la boutique Maboutique : connectez-vous, ou créez votre compte avec cette adresse.');
      audit('admin_added', req, req.user.id);
      res.status(201).json(list());
    });

    app.delete('/api/admin/admins/:id', limit, requireAdmin, async (req, res) => {
      await reauthenticate(req);
      const email = [...emails].find((e) => vault.index(e) === req.params.id) || fail(404, 'Administrateur introuvable.');
      if (fixed.has(email)) fail(409, 'Cet administrateur est défini sur le serveur.');
      if (email === emailOf(req.user)) fail(409, 'Vous ne pouvez pas retirer vos propres droits.');
      q.remove.run(req.params.id);
      emails.delete(email);
      const user = q.user.get(req.params.id);
      if (user) q.delNotify.run(user.id);
      for (const to of [...notifications.recipients(), email]) {
        warn(to, `${emailOf(req.user)} a retiré les droits d’administrateur de ${email}.`);
      }
      audit('admin_removed', req, req.user.id);
      res.json(list());
    });
  }

  return { emails, mount };
}

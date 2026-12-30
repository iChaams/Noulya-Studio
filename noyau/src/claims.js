// Réclamations sur une commande : dépôt par le client, réponse et suivi par l'administrateur.
import { referenceOf } from './orders.js';
import { createThrottle } from './security.js';

const toId = (v) => (/^\d{1,9}$/.test(v) ? Number(v) : 0);

export function mountClaims(app, {
  db, vault, mailer, baseUrl, contactTo, notifications, requireAuth, requireAdmin, orders, emailOf, readMessage, background, fail,
}) {
  const sql = (s) => db.prepare(s);
  const q = {
    insert: sql("INSERT INTO claims (user_id, order_id, data_enc) VALUES (?, ?, '')"),
    setData: sql('UPDATE claims SET data_enc = ? WHERE id = ?'),
    setStatus: sql('UPDATE claims SET status = ? WHERE id = ?'),
    claim: sql('SELECT * FROM claims WHERE id = ?'),
    ofUser: sql('SELECT * FROM claims WHERE user_id = ? ORDER BY id DESC LIMIT 100'),
    all: sql("SELECT * FROM claims ORDER BY status = 'done', id DESC LIMIT 200"),
    user: sql('SELECT * FROM users WHERE id = ?'),
  };
  const throttle = createThrottle({ windowMs: 60 * 60_000, max: 5 });

  const read = (c) => JSON.parse(vault.decrypt(c.data_enc, `claim:${c.id}`));
  const write = (id, data) => q.setData.run(vault.encrypt(JSON.stringify(data), `claim:${id}`), id);
  const view = (c) => ({
    id: c.id, orderId: c.order_id, reference: referenceOf(c.order_id), status: c.status, createdAt: c.created_at, ...read(c),
  });
  const adminView = (c) => {
    const user = q.user.get(c.user_id);
    return { ...view(c), username: user.username, email: emailOf(user) };
  };
  const ofUser = (userId) => q.ofUser.all(userId).map(view);

  app.get('/api/claims', requireAuth, (req, res) => res.json(ofUser(req.user.id)));

  app.post('/api/claims', requireAuth, (req, res) => {
    const order = orders.ofUser(req.user.id).find((o) => o.id === req.body.orderId)
      || fail(404, 'Commande introuvable.');
    const message = readMessage(req.body.message);
    if (!throttle.hit(req.user.id)) fail(429, 'Trop de messages, réessayez plus tard.');
    const id = Number(q.insert.run(req.user.id, order.id).lastInsertRowid);
    write(id, { message, replies: [] });
    // La réclamation est enregistrée : un e-mail en échec ne la fait pas perdre.
    for (const admin of notifications.recipients()) {
      background(mailer.sendContact(admin, {
        name: req.user.username, email: emailOf(req.user), subject: `Réclamation, commande ${order.reference}`,
        message: `${message}\n\nRépondre : ${baseUrl}/profile.html#sav`,
      }));
    }
    res.status(201).json(ofUser(req.user.id));
  });

  app.get('/api/admin/claims', requireAdmin, (req, res) => res.json(q.all.all().map(adminView)));

  // Une réponse clôt la réclamation ; sans réponse, seul le statut change.
  app.put('/api/admin/claims/:id', requireAdmin, (req, res) => {
    const claim = q.claim.get(toId(req.params.id)) || fail(404, 'Réclamation introuvable.');
    if (req.body.reply !== undefined) {
      const text = readMessage(req.body.reply, 2);
      const data = read(claim);
      data.replies.push({ text, at: new Date().toISOString() });
      write(claim.id, data);
      q.setStatus.run('done', claim.id);
      background(mailer.sendClaimReply(emailOf(q.user.get(claim.user_id)), referenceOf(claim.order_id), text,
        `${baseUrl}/profile.html#reclamation`, contactTo));
    } else {
      if (!['open', 'done'].includes(req.body.status)) fail(400, 'Statut inconnu.');
      q.setStatus.run(req.body.status, claim.id);
    }
    res.json(adminView(q.claim.get(claim.id)));
  });

  return { ofUser };
}

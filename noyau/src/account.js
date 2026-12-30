// Espace client : liste de souhaits, carnet d'adresses et export des données.
import { readAddress } from './orders.js';
import { rateLimit } from './security.js';

const MAX_WISHES = 50;
const MAX_ADDRESSES = 5;
const toId = (v) => (/^\d{1,9}$/.test(v) ? Number(v) : 0);

export function mountAccount(app, { db, vault, requireAuth, publicUser, orders, claims, fail }) {
  const sql = (s) => db.prepare(s);
  const q = {
    product: sql('SELECT id FROM products WHERE id = ?'),
    wishes: sql(`SELECT w.product_id AS id, p.name FROM wishlist w JOIN products p ON p.id = w.product_id
      WHERE w.user_id = ? ORDER BY w.rowid DESC`),
    countWishes: sql('SELECT COUNT(*) AS n FROM wishlist WHERE user_id = ?'),
    addWish: sql('INSERT OR IGNORE INTO wishlist (user_id, product_id) VALUES (?, ?)'),
    delWish: sql('DELETE FROM wishlist WHERE user_id = ? AND product_id = ?'),
    addresses: sql('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id'),
    address: sql('SELECT * FROM addresses WHERE id = ? AND user_id = ?'),
    addAddress: sql('INSERT INTO addresses (user_id, data_enc) VALUES (?, ?)'),
    setAddress: sql('UPDATE addresses SET data_enc = ? WHERE id = ? AND user_id = ?'),
    delAddress: sql('DELETE FROM addresses WHERE id = ? AND user_id = ?'),
    setDefault: sql('UPDATE addresses SET is_default = (id = ?) WHERE user_id = ?'),
    setBilling: sql('UPDATE addresses SET is_billing = (id = ?) WHERE user_id = ?'),
  };

  const context = (userId) => `address:${userId}`;
  const addressesOf = (userId) => q.addresses.all(userId).map((a) => (
    { id: a.id, isDefault: !!a.is_default, isBilling: !!a.is_billing, ...JSON.parse(vault.decrypt(a.data_enc, context(userId))) }));
  const seal = (userId, body) => vault.encrypt(JSON.stringify(readAddress(body, fail)), context(userId));
  const found = (req) => q.address.get(toId(req.params.id), req.user.id) || fail(404, 'Adresse introuvable.');
  const limit = rateLimit({ windowMs: 15 * 60_000, max: 100 });

  app.get('/api/wishlist', requireAuth, (req, res) => res.json(q.wishes.all(req.user.id)));
  app.put('/api/wishlist/:id', limit, requireAuth, (req, res) => {
    const id = toId(req.params.id);
    if (!q.product.get(id)) fail(404, 'Produit introuvable.');
    if (q.countWishes.get(req.user.id).n >= MAX_WISHES) fail(409, 'Votre liste de souhaits est pleine.');
    q.addWish.run(req.user.id, id);
    res.json({ ok: true });
  });
  app.delete('/api/wishlist/:id', limit, requireAuth, (req, res) => {
    q.delWish.run(req.user.id, toId(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/addresses', requireAuth, (req, res) => res.json(addressesOf(req.user.id)));
  app.post('/api/addresses', limit, requireAuth, (req, res) => {
    const existing = q.addresses.all(req.user.id);
    if (existing.length >= MAX_ADDRESSES) fail(409, `${MAX_ADDRESSES} adresses au maximum.`);
    const id = Number(q.addAddress.run(req.user.id, seal(req.user.id, req.body)).lastInsertRowid);
    if (!existing.length || req.body.isDefault === true) q.setDefault.run(id, req.user.id);
    if (!existing.length || req.body.isBilling === true) q.setBilling.run(id, req.user.id);
    res.status(201).json(addressesOf(req.user.id));
  });
  app.put('/api/addresses/:id', limit, requireAuth, (req, res) => {
    const { id } = found(req);
    q.setAddress.run(seal(req.user.id, req.body), id, req.user.id);
    if (req.body.isDefault === true) q.setDefault.run(id, req.user.id);
    if (req.body.isBilling === true) q.setBilling.run(id, req.user.id);
    res.json(addressesOf(req.user.id));
  });
  app.delete('/api/addresses/:id', limit, requireAuth, (req, res) => {
    q.delAddress.run(found(req).id, req.user.id);
    const left = q.addresses.all(req.user.id);
    if (left.length && !left.some((a) => a.is_default)) q.setDefault.run(left[0].id, req.user.id);
    if (left.length && !left.some((a) => a.is_billing)) q.setBilling.run(left[0].id, req.user.id);
    res.json(addressesOf(req.user.id));
  });

  // Droit à la portabilité (RGPD) : tout ce que le client peut consulter, en un fichier.
  app.get('/api/me/export', limit, requireAuth, (req, res) => {
    const { isAdmin, mfaMethods, passkeys, needsCompletion, ...profile } = publicUser(req.user);
    res.attachment('mes-donnees-maboutique.json').json({
      profil: profile,
      adresses: addressesOf(req.user.id),
      commandes: orders.ofUser(req.user.id),
      reclamations: claims.ofUser(req.user.id),
      listeDeSouhaits: q.wishes.all(req.user.id),
    });
  });
}

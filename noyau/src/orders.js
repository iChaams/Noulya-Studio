// Commandes : prix et stock calculés ici uniquement, réservation du stock jusqu'au paiement.
import express from 'express';
import { createInvoices } from './invoices.js';
import { relayFinder } from './geo.js';
import { COUNTRIES, countryOf, zoneOf } from './countries.js';
import { cleanString, rateLimit } from './security.js';

export const WEBHOOK_PATH = '/api/stripe/webhook';
// Stripe impose au moins 30 minutes à une page de paiement.
const HOLD = 31 * 60_000;
const ZONES = ['fr', 'eu', 'all'];

export const referenceOf = (id) => `NL-${String(id).padStart(6, '0')}`;
const toId = (v) => (/^\d{1,9}$/.test(v) ? Number(v) : 0);
const isAmount = (n) => Number.isInteger(n) && n >= 0 && n <= 1_000_000;
const euros = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
// Erreurs Stripe dont l'issue est inconnue : le remboursement a peut-être eu lieu.
const UNCERTAIN = ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError', 'StripeIdempotencyError'];

function readPostal(a, fail) {
  const country = countryOf(cleanString(a?.countryCode, 2)) || fail(400, 'Nous ne livrons pas dans ce pays.');
  const address = {
    firstName: cleanString(a?.firstName, 60), lastName: cleanString(a?.lastName, 60),
    line1: cleanString(a?.line1, 100), line2: cleanString(a?.line2, 100),
    postalCode: cleanString(a?.postalCode, 8).toUpperCase(), city: cleanString(a?.city, 60),
    countryCode: country.code, country: country.name,
  };
  if (!address.firstName || !address.lastName || !address.line1 || !address.city) fail(400, 'Adresse incomplète.');
  return address;
}

const validPostal = (address) => new RegExp(`^(?:${countryOf(address.countryCode).postal})$`).test(address.postalCode);

// La facturation accepte aussi l'outre-mer et ne demande pas de téléphone.
function readBilling(a, fail) {
  const address = readPostal(a, fail);
  const french = address.countryCode === 'FR';
  if (french) address.country = 'France';
  if (french ? !/^\d{5}$/.test(address.postalCode) : !validPostal(address)) fail(400, 'Code postal de facturation invalide.');
  return address;
}

export function readAddress(a, fail) {
  const address = { ...readPostal(a, fail), phone: cleanString(a?.phone, 20) };
  if (!validPostal(address)) fail(400, `Code postal invalide pour : ${address.country}.`);
  if (!/^\+?[\d .-]{8,20}$/.test(address.phone)) fail(400, 'Numéro de téléphone invalide (demandé par le livreur).');
  return address;
}

export function mountOrders(app, {
  db, vault, env, payments, mailer, baseUrl, notifications, requireAuth, requireAdmin, isAdmin, emailOf, background, fail,
}) {
  const invoices = createInvoices({ db, vault, env, referenceOf });
  invoices.backfill();
  const sql = (s) => db.prepare(s);
  const q = {
    product: sql('SELECT * FROM products WHERE id = ?'),
    sizes: sql('SELECT size, stock FROM product_sizes WHERE product_id = ?'),
    stock: sql('UPDATE products SET stock = MAX(0, stock + ?) WHERE id = ?'),
    sizeStock: sql('UPDATE product_sizes SET stock = MAX(0, stock + ?) WHERE product_id = ? AND size = ?'),
    methods: sql('SELECT * FROM shipping_methods ORDER BY price_cents, id'),
    method: sql('SELECT * FROM shipping_methods WHERE id = ?'),
    addMethod: sql('INSERT INTO shipping_methods (name, description, price_cents, free_from_cents, relay, active, zone) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    setMethod: sql('UPDATE shipping_methods SET name = ?, description = ?, price_cents = ?, free_from_cents = ?, relay = ?, active = ?, zone = ? WHERE id = ?'),
    insert: sql(`INSERT INTO orders (user_id, subtotal_cents, shipping_name, shipping_cents, total_cents, data_enc, expires_at)
      VALUES (?, ?, ?, ?, ?, '', ?)`),
    setData: sql('UPDATE orders SET data_enc = ? WHERE id = ?'),
    addItem: sql('INSERT INTO order_items (order_id, product_id, name, size, unit_cents, qty) VALUES (?, ?, ?, ?, ?, ?)'),
    items: sql('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid'),
    order: sql('SELECT * FROM orders WHERE id = ?'),
    // Les paiements abandonnés ne sont pas montrés, les commandes remboursées si.
    ofUser: sql("SELECT * FROM orders WHERE user_id = ? AND (status <> 'cancelled' OR paid_at IS NOT NULL) ORDER BY id DESC LIMIT 200"),
    user: sql('SELECT * FROM users WHERE id = ?'),
    cancelling: sql("SELECT * FROM orders WHERE status = 'cancelling'"),
    startRefund: sql("UPDATE orders SET status = 'cancelling' WHERE id = ? AND status = 'paid'"),
    refunded: sql("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'cancelling'"),
    keepPaid: sql("UPDATE orders SET status = 'paid' WHERE id = ? AND status = 'cancelling'"),
    pendingOfUser: sql("SELECT * FROM orders WHERE user_id = ? AND status = 'pending'"),
    expired: sql("SELECT * FROM orders WHERE status = 'pending' AND expires_at < ?"),
    forAdmin: sql("SELECT * FROM orders WHERE status IN ('paid', 'shipped') ORDER BY status = 'shipped', id DESC LIMIT 200"),
    setSession: sql("UPDATE orders SET stripe_session = ? WHERE id = ? AND status = 'pending'"),
    paid: sql("UPDATE orders SET status = 'paid', paid_at = datetime('now') WHERE id = ? AND status = 'pending'"),
    cancel: sql("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'pending'"),
    ship: sql("UPDATE orders SET status = 'shipped', tracking = ? WHERE id = ? AND status IN ('paid', 'shipped')"),
  };

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const dataOf = (o) => JSON.parse(vault.decrypt(o.data_enc, `order:${o.id}`));
  const methodView = (m) => ({
    id: m.id, name: m.name, description: m.description, price: m.price_cents,
    freeFrom: m.free_from_cents, relay: !!m.relay, active: !!m.active, zone: m.zone,
  });
  // Commandes antérieures à la facturation séparée : même adresse que la livraison.
  const addressesOf = (o) => {
    const { address, billing } = dataOf(o);
    const { phone, relay, ...fallback } = address;
    return { address, billing: billing || fallback };
  };
  const view = (o) => ({
    id: o.id, reference: referenceOf(o.id), status: o.status, createdAt: o.created_at,
    items: q.items.all(o.id).map((i) => (
      { id: i.product_id, name: i.name, size: i.size || undefined, qty: i.qty, price: i.unit_cents })),
    subtotal: o.subtotal_cents, shipping: { name: o.shipping_name, price: o.shipping_cents }, total: o.total_cents,
    tracking: o.tracking, ...addressesOf(o), refunded: o.status === 'cancelled' && !!o.paid_at,
    invoices: invoices.of(o.id),
  });

  const orderUrl = (id) => `${baseUrl}/commande.html?id=${id}`;
  // L'adresse actuelle du compte, qui a pu changer depuis la commande.
  const mailOf = (o) => {
    const user = o.user_id && q.user.get(o.user_id);
    return user ? emailOf(user) : dataOf(o).email;
  };

  // Pièce jointe aux e-mails de commande, si elle a été émise.
  const attachment = (orderId, kind) => {
    const row = invoices.find(orderId, kind);
    return row && { filename: `${row.number}.pdf`, content: invoices.render(row), contentType: 'application/pdf' };
  };

  function markPaid(order) {
    const done = transaction(() => {
      if (!q.paid.run(order.id).changes) return false;
      invoices.issue(q.order.get(order.id), 'invoice');
      return true;
    });
    if (!done) return;
    const reference = referenceOf(order.id);
    const total = euros(order.total_cents);
    background(mailer.sendOrderPaid(mailOf(order), reference, total, orderUrl(order.id), attachment(order.id, 'invoice')));
    for (const admin of notifications.recipients()) background(mailer.sendNewOrder(admin, reference, total, `${baseUrl}/profile.html#ventes`));
  }

  // Une session n'est prise en compte que si le montant réellement payé est celui de la commande.
  function applySession(session) {
    const order = q.order.get(toId(session.client_reference_id));
    if (!order || order.stripe_session !== session.id || session.payment_status !== 'paid') return;
    if (session.amount_total !== order.total_cents || session.currency !== 'eur') {
      console.error('montant payé incohérent', order.id);
      return;
    }
    if (order.status === 'cancelled') console.error('paiement reçu pour une commande annulée, à rembourser', order.id);
    else markPaid(order);
  }

  // Passe la commande à « annulée » et remet les articles en stock, une seule fois.
  function release(order, statement = q.cancel) {
    return transaction(() => {
      if (!statement.run(order.id).changes) return false;
      for (const i of q.items.all(order.id)) {
        q.stock.run(i.qty, i.product_id);
        if (i.size) q.sizeStock.run(i.qty, i.product_id, i.size);
      }
      // Ne fait rien pour une commande jamais facturée.
      invoices.issue(order, 'credit');
      return true;
    });
  }

  // « cancelling » bloque l'expédition pendant le remboursement.
  async function refund(order) {
    q.startRefund.run(order.id);
    if (q.order.get(order.id).status !== 'cancelling') fail(409, 'Cette commande ne peut plus être annulée.');
    try {
      await payments.refund(order.stripe_session, order.id);
    } catch (e) {
      if (e.code !== 'charge_already_refunded') {
        console.error('remboursement', order.id, e.type || e.message);
        if (!UNCERTAIN.includes(e.type)) q.keepPaid.run(order.id);
        fail(502, 'Le remboursement n’a pas pu être confirmé, réessayez plus tard ou contactez-nous.');
      }
    }
    if (!release(order, q.refunded)) return;
    const reference = referenceOf(order.id);
    const total = euros(order.total_cents);
    background(mailer.sendOrderCancelled(mailOf(order), reference, total, orderUrl(order.id), attachment(order.id, 'credit')));
    for (const admin of notifications.recipients()) background(mailer.sendCancelNotice(admin, reference, total, `${baseUrl}/profile.html#ventes`));
  }

  // Le stock n'est libéré qu'une fois la page de paiement fermée : on ne peut plus payer une commande annulée.
  async function cancel(order) {
    if (order.stripe_session && payments) {
      try {
        await payments.expire(order.stripe_session);
      } catch {
        const session = await payments.retrieve(order.stripe_session);
        if (session.status !== 'expired') {
          applySession(session);
          return;
        }
      }
    }
    release(order);
  }

  async function sync(order) {
    if (order.status === 'pending' && order.stripe_session && payments) {
      applySession(await payments.retrieve(order.stripe_session));
    }
    return q.order.get(order.id);
  }

  const sweep = async () => {
    for (const order of q.expired.all(Date.now())) {
      await cancel(order).catch((e) => console.error('order sweep', order.id, e.message));
    }
    // Remboursements restés sans réponse : relancés sans risque grâce à la clé d'idempotence.
    for (const order of payments ? q.cancelling.all() : []) {
      await refund(order).catch((e) => console.error('order sweep', order.id, e.message));
    }
  };
  setInterval(sweep, 5 * 60_000).unref();
  app.locals.sweepOrders = sweep;

  const cancelPending = async (userId) => {
    for (const order of q.pendingOfUser.all(userId)) await cancel(order);
  };

  function readLines(list) {
    if (!Array.isArray(list) || !list.length || list.length > 50) fail(400, 'Panier vide ou invalide.');
    const lines = new Map();
    for (const l of list) {
      const size = cleanString(l?.size, 20);
      if (!Number.isInteger(l?.id) || !Number.isInteger(l.qty) || l.qty < 1 || l.qty > 100) fail(400, 'Panier invalide.');
      const key = `${l.id}:${size}`;
      lines.set(key, { id: l.id, size, qty: (lines.get(key)?.qty || 0) + l.qty });
    }
    return [...lines.values()];
  }

  // Aucun await : vérification du stock, réservation et écriture forment un tout.
  function reserve(user, body) {
    const address = readAddress(body.address, fail);
    const method = q.method.get(toId(String(body.shippingId)));
    if (!method?.active) fail(400, 'Choisissez un mode de livraison.');
    if (method.zone !== 'all' && method.zone !== zoneOf(address.countryCode)) {
      fail(400, 'Ce mode de livraison n’est pas proposé pour ce pays.');
    }
    const relay = method.relay ? cleanString(body.relay, 200) : '';
    if (method.relay && !relay) fail(400, 'Choisissez un point relais.');
    const { phone, ...same } = address;
    const billing = body.billing ? readBilling(body.billing, fail) : same;

    return transaction(() => {
      // Une requête simultanée a pu réserver pendant l'annulation de l'ancienne commande.
      if (q.pendingOfUser.get(user.id)) fail(409, 'Une commande est déjà en attente de paiement, réessayez.');
      const items = readLines(body.items).map(({ id, size, qty }) => {
        const p = q.product.get(id);
        if (!p) fail(409, 'Un article n’est plus disponible, vérifiez votre panier.');
        const sizes = q.sizes.all(id);
        const stock = sizes.length ? sizes.find((s) => s.size === size)?.stock || 0 : p.stock;
        if ((!sizes.length && size) || qty > stock) fail(409, `Stock insuffisant pour « ${p.name} ».`);
        q.stock.run(-qty, id);
        if (size) q.sizeStock.run(-qty, id, size);
        return { id, name: p.name, size, qty, price: p.price_cents };
      });
      const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
      const free = method.free_from_cents !== null && subtotal >= method.free_from_cents;
      const shipping = { name: method.name, price: free ? 0 : method.price_cents };
      const total = subtotal + shipping.price;
      // Le client ne fixe aucun prix : il confirme seulement le total qu'il a vu.
      if (body.expectedTotal !== total) fail(409, 'Les prix ont changé, vérifiez le nouveau total.');

      const expiresAt = Date.now() + HOLD;
      const id = Number(q.insert.run(user.id, subtotal, shipping.name, shipping.price, total, expiresAt).lastInsertRowid);
      const email = emailOf(user);
      const data = { email, address: relay ? { ...address, relay } : address, billing };
      q.setData.run(vault.encrypt(JSON.stringify(data), `order:${id}`), id);
      for (const i of items) q.addItem.run(id, i.id, i.name, i.size, i.price, i.qty);
      return { orderId: id, reference: referenceOf(id), email, items, shipping, expiresAt };
    });
  }

  app.post(WEBHOOK_PATH, express.raw({ type: 'application/json', limit: '64kb' }), (req, res) => {
    let event;
    try {
      event = payments.parseEvent(req.body, req.get('stripe-signature'));
    } catch {
      return res.status(400).json({ error: 'Signature invalide.' });
    }
    if (event.type === 'checkout.session.completed') applySession(event.data.object);
    res.json({ received: true });
  });

  return {
    cancelPending,
    ofUser: (userId) => q.ofUser.all(userId).map(view),
    // Monté après les contrôles communs (origine, JSON).
    routes() {
      const limit = rateLimit({ windowMs: 15 * 60_000, max: 20 });

      app.get('/api/shipping', (req, res) =>
        res.json({
          enabled: !!payments, relayFinder: relayFinder(env), methods: q.methods.all().filter((m) => m.active).map(methodView),
          countries: COUNTRIES.map(({ code, name, postal, example }) => ({ code, name, postal, example })),
          // Pays déduit de l'IP par Cloudflare : sert seulement à préremplir le formulaire.
          country: COUNTRIES.find((c) => c.code === req.get('cf-ipcountry'))?.code || 'FR',
        }));

      app.post('/api/orders', limit, requireAuth, async (req, res) => {
        if (isAdmin(req.user)) fail(403, 'Un compte administrateur ne peut pas passer commande.');
        if (!payments) fail(503, 'Le paiement en ligne n’est pas encore activé.');
        if (req.body.acceptTerms !== true) fail(400, 'Vous devez accepter les conditions générales de vente.');
        // Une seule commande en attente par client : le stock ne peut pas être bloqué à répétition.
        await cancelPending(req.user.id);
        const order = reserve(req.user, req.body);
        let session;
        try {
          session = await payments.createSession({
            ...order,
            successUrl: `${orderUrl(order.orderId)}&success=1`,
            cancelUrl: `${baseUrl}/commander.html?cancel=${order.orderId}`,
          });
        } catch (e) {
          release(q.order.get(order.orderId));
          console.error('stripe', e.type || e.message);
          fail(502, 'Le service de paiement est indisponible, réessayez.');
        }
        if (!q.setSession.run(session.id, order.orderId).changes) {
          await payments.expire(session.id).catch(() => {});
          fail(409, 'Commande remplacée, recommencez.');
        }
        res.status(201).json({ id: order.orderId, url: session.url });
      });

      const own = (req) => {
        const order = q.order.get(toId(req.params.id));
        return order && order.user_id === req.user.id ? order : fail(404, 'Commande introuvable.');
      };

      app.get('/api/orders', requireAuth, (req, res) => res.json(q.ofUser.all(req.user.id).map(view)));
      app.get('/api/orders/:id', requireAuth, async (req, res) => {
        const order = own(req);
        // Sans webhook (ou avant son arrivée), l'état est demandé à Stripe.
        res.json(view(await sync(order).catch(() => order)));
      });
      app.post('/api/orders/:id/cancel', limit, requireAuth, async (req, res) => {
        const order = own(req);
        if (order.status === 'pending') await cancel(order);
        else if (req.body.refund === true && (order.status === 'paid' || order.status === 'cancelling')) {
          // « refund » doit être demandé : un simple lien de retour de paiement ne rembourse jamais.
          if (!payments) fail(503, 'Annulation en ligne indisponible, contactez-nous.');
          await refund(order);
        } else if (req.body.refund === true && order.status === 'shipped') {
          fail(409, 'Cette commande est déjà expédiée.');
        }
        res.json(view(q.order.get(order.id)));
      });

      app.get('/api/orders/:id/invoices/:kind', limit, requireAuth, (req, res) => {
        const order = isAdmin(req.user) ? q.order.get(toId(req.params.id)) : own(req);
        const row = (order && invoices.find(order.id, req.params.kind)) || fail(404, 'Facture introuvable.');
        res.type('application/pdf').attachment(`${row.number}.pdf`);
        invoices.render(row).pipe(res);
      });

      app.get('/api/admin/invoices', requireAdmin, (req, res) =>
        res.json({ enabled: invoices.enabled, list: invoices.all() }));
      app.get('/api/admin/orders', requireAdmin, (req, res) =>
        res.json(q.forAdmin.all().map((o) => ({ ...view(o), email: dataOf(o).email }))));
      app.put('/api/admin/orders/:id', requireAdmin, (req, res) => {
        const tracking = cleanString(req.body.tracking, 60);
        const before = q.order.get(toId(req.params.id));
        if (!before || !q.ship.run(tracking, before.id).changes) fail(409, 'Cette commande ne peut pas être expédiée.');
        if (before.status === 'paid') {
          background(mailer.sendOrderShipped(
            mailOf(before),  referenceOf(before.id), before.shipping_name, tracking, orderUrl(before.id)));
        }
        res.json({ ok: true });
      });

      function readMethod(b) {
        const name = cleanString(b.name, 60);
        const freeFrom = b.freeFrom ?? null;
        if (!name) fail(400, 'Nom du livreur requis.');
        if (!isAmount(b.price) || (freeFrom !== null && !isAmount(freeFrom))) fail(400, 'Montant invalide.');
        if (!ZONES.includes(b.zone)) fail(400, 'Zone de livraison invalide.');
        return [name, cleanString(b.description, 160), b.price, freeFrom, b.relay === true ? 1 : 0, b.active === true ? 1 : 0, b.zone];
      }
      app.get('/api/admin/shipping', requireAdmin, (req, res) => res.json(q.methods.all().map(methodView)));
      app.post('/api/admin/shipping', requireAdmin, (req, res) => {
        q.addMethod.run(...readMethod(req.body));
        res.status(201).json({ ok: true });
      });
      app.put('/api/admin/shipping/:id', requireAdmin, (req, res) => {
        if (!q.setMethod.run(...readMethod(req.body), toId(req.params.id)).changes) fail(404, 'Livreur introuvable.');
        res.json({ ok: true });
      });
    },
  };
}

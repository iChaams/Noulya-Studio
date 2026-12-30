// Factures et avoirs : numérotation continue, contenu figé à l'émission, PDF produit à la demande.
import PDFDocument from 'pdfkit';

const PREFIX = { invoice: 'F', credit: 'A' };
const today = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const frDate = (date) => date.slice(0, 10).split('-').reverse().join('/');
const euros = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
// Les polices intégrées au PDF ne couvrent que l'alphabet latin occidental.
const latin = (text) => String(text).normalize('NFC').replace(/[^\n\x20-\x7e\xa0-\xff€‘’“”–—…œŒ]/g,
  (c) => c.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || '?');

// Sans ces mentions obligatoires, aucune facture n'est émise : elles le seront une fois la configuration complète.
export function sellerFrom(env) {
  const seller = {
    name: (env.SELLER_NAME || '').trim(),
    address: (env.SELLER_ADDRESS || '').split(';').map((l) => l.trim()).filter(Boolean),
    siret: (env.SELLER_SIRET || '').trim(),
    legal: (env.SELLER_LEGAL || '').trim(),
    vatNumber: (env.SELLER_VAT_NUMBER || '').trim(),
    vatRate: Number((env.SELLER_VAT_RATE || '0').replace(',', '.')),
  };
  const complete = seller.name && seller.address.length && seller.siret
    && seller.vatRate >= 0 && seller.vatRate < 100 && (!seller.vatRate || seller.vatNumber);
  return complete ? seller : null;
}

export function createInvoices({ db, vault, env, referenceOf }) {
  const seller = sellerFrom(env);
  const sql = (s) => db.prepare(s);
  const q = {
    find: sql('SELECT * FROM invoices WHERE order_id = ? AND kind = ?'),
    ofOrder: sql('SELECT * FROM invoices WHERE order_id = ? ORDER BY id'),
    all: sql('SELECT * FROM invoices ORDER BY id DESC LIMIT 1000'),
    count: sql('SELECT COUNT(*) AS n FROM invoices WHERE number LIKE ?'),
    add: sql('INSERT INTO invoices (number, kind, order_id, data_enc) VALUES (?, ?, ?, ?)'),
    items: sql('SELECT * FROM order_items WHERE order_id = ? ORDER BY rowid'),
    missing: sql(`SELECT * FROM orders o WHERE paid_at IS NOT NULL AND (
      NOT EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.kind = 'invoice')
      OR (status = 'cancelled' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.kind = 'credit')))
      ORDER BY paid_at, id`),
  };

  const read = (row) => JSON.parse(vault.decrypt(row.data_enc, `invoice:${row.number}`));
  const view = (row) => ({ kind: row.kind, number: row.number, date: read(row).date });

  // À appeler dans la transaction qui change le statut de la commande : pas de trou ni de doublon.
  function issue(order, kind) {
    if (!seller || q.find.get(order.id, kind)) return;
    const original = kind === 'credit' ? q.find.get(order.id, 'invoice') : null;
    if (kind === 'credit' && !original) return;
    const date = today();
    const prefix = `${PREFIX[kind]}-${date.slice(0, 4)}-`;
    const number = `${prefix}${String(q.count.get(`${prefix}%`).n + 1).padStart(6, '0')}`;
    const source = original ? read(original) : null;
    const data = source ? { ...source, date, cancels: source.number } : (() => {
      const { email, address, billing } = JSON.parse(vault.decrypt(order.data_enc, `order:${order.id}`));
      return {
        date, seller, email, delivery: address, billing: billing || address, paidAt: order.paid_at,
        reference: referenceOf(order.id),
        items: q.items.all(order.id).map((i) => ({ name: i.name, size: i.size, qty: i.qty, price: i.unit_cents })),
        shipping: { name: order.shipping_name, price: order.shipping_cents }, total: order.total_cents,
      };
    })();
    q.add.run(number, kind, order.id, vault.encrypt(JSON.stringify({ ...data, number, kind }), `invoice:${number}`));
  }

  // Commandes payées avant que la facturation soit configurée.
  function backfill() {
    if (!seller) return console.warn('Facturation désactivée : renseignez SELLER_NAME, SELLER_ADDRESS et SELLER_SIRET.');
    for (const order of q.missing.all()) {
      db.exec('BEGIN IMMEDIATE');
      try {
        issue(order, 'invoice');
        if (order.status === 'cancelled') issue(order, 'credit');
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  function render(row) {
    const d = read(row);
    const credit = d.kind === 'credit';
    const sign = credit ? -1 : 1;
    const title = `${credit ? 'Avoir' : 'Facture'} ${d.number}`;
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: title, Author: d.seller.name } });
    const write = (text, x, y, options) => doc.text(latin(text), x, y, options);
    const bold = (size = 10) => doc.font('Helvetica-Bold').fontSize(size);
    const normal = (size = 10) => doc.font('Helvetica').fontSize(size);

    bold(16);
    write(d.seller.name, 50, 50, { width: 250 });
    normal();
    write([...d.seller.address, `SIRET ${d.seller.siret}`, d.seller.legal,
      d.seller.vatNumber && `TVA ${d.seller.vatNumber}`].filter(Boolean).join('\n'), 50, doc.y + 4, { width: 250 });
    const sellerEnd = doc.y;

    bold(16);
    write(title, 310, 50, { width: 235, align: 'right' });
    normal();
    write([`Date d’émission : ${frDate(d.date)}`, `Commande ${d.reference}`,
      credit && `Annule la facture ${d.cancels}`].filter(Boolean).join('\n'), 310, doc.y + 4, { width: 235, align: 'right' });

    const top = Math.max(sellerEnd, doc.y) + 24;
    const block = (heading, a, x) => {
      bold();
      write(heading, x, top);
      normal();
      write([`${a.firstName} ${a.lastName}`, a.line1, a.line2, `${a.postalCode} ${a.city}`, a.country,
        a.relay && `Point relais : ${a.relay}`].filter(Boolean).join('\n'), x, doc.y + 2, { width: 230 });
      return doc.y;
    };
    let y = Math.max(block('Facturé à', d.billing, 50), block('Livré à', d.delivery, 310)) + 24;

    const row4 = (cells, style = normal) => {
      style();
      const height = doc.heightOfString(latin(cells[0]), { width: 270 });
      if (y + height > 740) {
        doc.addPage();
        y = 50;
      }
      write(cells[0], 50, y, { width: 270 });
      [[330, 40], [375, 80], [460, 85]].forEach(([x, width], i) => write(cells[i + 1], x, y, { width, align: 'right' }));
      y += height + 8;
    };
    row4(['Désignation', 'Qté', 'Prix unitaire', 'Montant'], bold);
    for (const i of d.items) {
      row4([`${i.name}${i.size ? ` (taille ${i.size})` : ''}`, String(i.qty), euros(i.price), euros(sign * i.price * i.qty)]);
    }
    row4([`Livraison : ${d.shipping.name}`, '1', euros(d.shipping.price), euros(sign * d.shipping.price)]);
    doc.moveTo(50, y).lineTo(545, y).stroke();
    y += 8;

    const rate = d.seller.vatRate;
    if (rate) {
      const net = Math.round((d.total * 100) / (100 + rate));
      row4(['', '', 'Total HT', euros(sign * net)]);
      row4(['', '', `TVA ${String(rate).replace('.', ',')} %`, euros(sign * (d.total - net))]);
    }
    row4(['', '', rate ? 'Total TTC' : 'Total', euros(sign * d.total)], bold);

    normal();
    write([!rate && 'TVA non applicable, art. 293 B du CGI.',
      credit ? 'Montant remboursé sur la carte bancaire utilisée pour le paiement.'
        : `Facture acquittée : payée par carte bancaire le ${frDate(d.paidAt)}.`,
      'Nature de l’opération : livraison de biens.'].filter(Boolean).join('\n'), 50, y + 16, { width: 495 });
    doc.end();
    return doc;
  }

  return {
    enabled: !!seller,
    issue,
    backfill,
    render,
    find: (orderId, kind) => q.find.get(orderId, kind),
    of: (orderId) => q.ofOrder.all(orderId).map(view),
    all: () => q.all.all().map((row) => {
      const { date, total, reference } = read(row);
      return { kind: row.kind, number: row.number, orderId: row.order_id, date, reference, total: row.kind === 'credit' ? -total : total };
    }),
  };
}

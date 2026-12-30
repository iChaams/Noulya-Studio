// Rubriques de l'administrateur dans l'espace client, chargées uniquement pour lui.
import { el, api, config, price, productImage } from './layout.js';

const $ = (id) => document.getElementById(id);
const form = $('productForm');
let editing = null;

function show(text, type = 'error') {
  $('msg').textContent = text;
  $('msg').className = text ? `msg ${type}` : 'msg';
}
const run = (task) => task().catch((err) => show(err.message));

const MAX_PHOTOS = 8;
let pending = []; // Photos choisies, pas encore envoyées.

// Redimensionne et réencode dans le navigateur : fichiers légers, métadonnées (GPS…) supprimées.
// Le canvas sert aussi d'aperçu : la CSP interdit les images « blob: » et « data: ».
async function prepare(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const thumb = (preview, textContent, onclick) => el('figure', {}, preview,
  el('button', { type: 'button', className: 'danger', textContent, onclick }));

function renderPhotos() {
  $('thumbs').replaceChildren(
    ...(editing?.images || []).map((image) => thumb(el('img', { src: image.url, alt: '' }), 'Supprimer',
      () => run(async () => {
        const waiting = pending;
        await saved(await api(`/api/admin/images/${image.id}`, 'DELETE'));
        pending = waiting;
        renderPhotos();
      }))),
    ...pending.map((canvas) => thumb(canvas, 'Retirer', () => {
      pending = pending.filter((other) => other !== canvas);
      renderPhotos();
    })));
}

// Les photos non envoyées (erreur en cours de route) restent en attente.
async function upload(product, photos) {
  let sent = 0;
  try {
    for (const canvas of photos) {
      show('Envoi des photos…', 'ok');
      product = await api(`/api/admin/products/${product.id}/images`, 'POST',
        { data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] });
      sent += 1;
    }
  } finally {
    await saved(product);
    pending = photos.slice(sent);
    renderPhotos();
  }
}

function edit(p) {
  editing = p;
  pending = [];
  form.reset();
  if (p) {
    for (const name of ['name', 'category', 'material', 'stones', 'description', 'stock']) form[name].value = p[name];
    form.price.value = (p.price / 100).toFixed(2).replace('.', ',');
    form.sizes.value = p.sizes.map((s) => `${s.size}:${s.stock}`).join(', ');
  }
  form.stock.disabled = !!form.sizes.value;
  $('formTitle').textContent = p ? `Modifier « ${p.name} »` : 'Nouvelle annonce';
  renderPhotos();
}

async function load() {
  const [products, publication] = await Promise.all([api('/api/admin/products'), api('/api/admin/publish')]);
  const { categories } = await config;
  const online = new Set(publication.ids);
  const changed = new Set(publication.changed);
  const status = (p) => {
    if (!publication.enabled) return '';
    const [textContent, style] = !online.has(p.id) ? ['Brouillon', '']
      : changed.has(p.id) ? ['Modifications à publier', ' cancelled'] : ['En ligne', ' shipped'];
    return el('span', { className: `badge${style}`, textContent });
  };
  // Le bouton disparaît une fois l'annonce à jour en production.
  const publishButton = (p) => publication.enabled && (!online.has(p.id) || changed.has(p.id)) ? el('button', {
    type: 'button', textContent: 'Publier',
    onclick: () => run(async () => {
      await api(`/api/admin/publish/${p.id}`, 'POST');
      await load();
      show(`« ${p.name} » publiée en production.`, 'ok');
    }),
  }) : '';
  $('list').replaceChildren(...products.map((p) => el('li', {},
    productImage(p),
    el('span', {}, el('strong', { textContent: p.name }), ' ', status(p), el('br'),
      `${categories[p.category]} · ${price(p.price)} · stock ${p.stock}${p.sizes.length ? ` (${p.sizes.map((s) => `${s.size}:${s.stock}`).join(', ')})` : ''}`),
    el('button', { type: 'button', className: 'secondary', textContent: 'Modifier', onclick: () => open(p) }),
    publishButton(p),
    el('button', {
      type: 'button', className: 'danger', textContent: 'Supprimer',
      onclick: () => run(() => remove(p, online.has(p.id))),
    }))));
}

// La liste et le formulaire ne sont jamais affichés en même temps.
function toggleForm(visible) {
  form.hidden = !visible;
  $('adList').hidden = visible;
}
function open(p) {
  show('');
  edit(p);
  toggleForm(true);
  form.scrollIntoView();
}
function close() {
  edit(null);
  toggleForm(false);
}

// Une annonce publiée peut être retirée de la production tout en restant ici.
function askRemoval(name) {
  const dialog = $('deleteDialog');
  $('deleteTitle').textContent = `Supprimer « ${name} » ?`;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
}

async function remove(p, published) {
  const choice = published ? await askRemoval(p.name)
    : confirm(`Supprimer définitivement « ${p.name} » ?`) && 'all';
  if (!choice) return;
  if (published) await api(`/api/admin/publish/${p.id}`, 'DELETE');
  if (choice === 'all') {
    await api(`/api/admin/products/${p.id}`, 'DELETE');
    if (editing?.id === p.id) edit(null);
  }
  await load();
  show(choice === 'all' ? 'Annonce supprimée.' : 'Annonce retirée de la production.', 'ok');
}

async function saved(product) {
  await load();
  edit(product);
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  run(async () => {
    const data = Object.fromEntries(new FormData(form));
    data.price = Math.round(Number(data.price.replace(/\s/g, '').replace(',', '.')) * 100);
    data.stock = Number(form.stock.value);
    // Une quantité oubliée donne NaN, refusé par le serveur plutôt que deviné.
    data.sizes = form.sizes.value.split(',').filter((s) => s.trim()).map((entry) => {
      const [size, stock] = entry.split(':');
      return { size: size.trim(), stock: stock?.trim() ? Number(stock) : NaN };
    });
    const button = e.submitter;
    button.disabled = true; // Évite de créer l'annonce deux fois pendant l'envoi des photos.
    try {
      const photos = pending;
      const product = editing
        ? await api(`/api/admin/products/${editing.id}`, 'PUT', data)
        : await api('/api/admin/products', 'POST', data);
      await upload(product, photos);
      close();
      show('Annonce enregistrée.', 'ok');
    } finally {
      button.disabled = false;
    }
  });
});

form.sizes.addEventListener('input', () => { form.stock.disabled = !!form.sizes.value.trim(); });

$('photo').addEventListener('change', (e) => run(async () => {
  const files = [...e.target.files];
  e.target.value = '';
  const free = MAX_PHOTOS - (editing?.images.length || 0) - pending.length;
  for (const file of files.slice(0, free)) pending.push(await prepare(file));
  renderPhotos();
  // Annonce existante : envoi immédiat. Nouvelle annonce : à l'enregistrement.
  if (editing && pending.length) await upload(editing, pending);
  if (files.length > free) show(`${MAX_PHOTOS} photos maximum par produit.`);
  else if (editing) show('Photos ajoutées.', 'ok');
  else show('Photos prêtes : elles seront envoyées à l’enregistrement.', 'ok');
}));

async function loadOrders() {
  const orders = await api('/api/admin/orders');
  $('orderList').replaceChildren(...orders.map((o) => {
    const a = o.address;
    const tracking = el('input', { value: o.tracking, placeholder: 'N° de suivi', maxLength: 60, ariaLabel: 'Numéro de suivi' });
    return el('li', {},
      el('span', {}, el('strong', { textContent: `${o.reference} · ${price(o.total)}` }), el('br'),
        o.items.map((i) => `${i.qty} × ${i.name}${i.size ? ` (${i.size})` : ''}`).join(', '), el('br'),
        `${a.firstName} ${a.lastName}, ${a.line1} ${a.line2}, ${a.postalCode} ${a.city}, ${a.country} · ${a.phone} · ${o.email}`, el('br'),
        `${o.shipping.name}${a.relay ? ` : ${a.relay}` : ''}`, el('br'),
        `Facturation : ${o.billing.firstName} ${o.billing.lastName}, ${o.billing.line1} ${o.billing.line2}, ${o.billing.postalCode} ${o.billing.city}`),
      tracking,
      el('button', {
        type: 'button', textContent: o.status === 'paid' ? 'Marquer expédiée' : 'Mettre à jour le suivi',
        onclick: () => run(async () => {
          await api(`/api/admin/orders/${o.id}`, 'PUT', { tracking: tracking.value });
          await loadOrders();
          show('Commande mise à jour.', 'ok');
        }),
      }));
  }));
}

const date = (value) => value.slice(0, 10).split('-').reverse().join('/');

async function loadInvoices() {
  const { enabled, list } = await api('/api/admin/invoices');
  $('invoiceWarning').hidden = enabled;
  $('invoiceList').replaceChildren(...(list.length ? list.map((i) => el('li', {},
    el('span', { textContent: `${i.number} · ${date(i.date)} · ${i.reference} · ${price(i.total)}` }),
    el('a', { className: 'btn secondary', href: `/api/orders/${i.orderId}/invoices/${i.kind}`, textContent: 'PDF' })))
    : [el('li', { className: 'hint', textContent: 'Aucune facture.' })]));
}

async function loadClaims() {
  const claims = await api('/api/admin/claims');
  const open = claims.filter((c) => c.status === 'open').length;
  $('claimTitle').textContent = open ? `Réclamations (${open} à traiter)` : 'Réclamations';
  const update = (id, body, message) => run(async () => {
    await api(`/api/admin/claims/${id}`, 'PUT', body);
    await loadClaims();
    show(message, 'ok');
  });
  $('claimList').replaceChildren(...(claims.length ? claims.map((c) => {
    const reply = el('textarea', { rows: 3, maxLength: 2000, placeholder: 'Votre réponse au client', ariaLabel: 'Réponse' });
    const done = c.status === 'done';
    return el('li', { className: 'panel' },
      el('div', { className: 'order-head' },
        el('strong', { textContent: `${c.reference} · ${c.username} · ${date(c.createdAt)}` }),
        el('span', { className: `badge${done ? ' shipped' : ''}`, textContent: done ? 'Traitée' : 'À traiter' }),
        el('a', { href: `mailto:${c.email}`, textContent: c.email })),
      el('p', { className: 'description', textContent: c.message }),
      ...c.replies.map((r) => el('p', { className: 'description reply', textContent: `Réponse du ${date(r.at)} :\n${r.text}` })),
      reply,
      el('div', { className: 'actions' },
        el('button', {
          type: 'button', textContent: 'Envoyer la réponse',
          onclick: () => update(c.id, { reply: reply.value }, 'Réponse envoyée.'),
        }),
        el('button', {
          type: 'button', className: 'secondary', textContent: done ? 'Rouvrir' : 'Marquer traitée',
          onclick: () => update(c.id, { status: done ? 'open' : 'done' }, 'Réclamation mise à jour.'),
        })));
  }) : [el('li', { className: 'hint', textContent: 'Aucune réclamation.' })]));
}

const toCents = (text) => Math.round(Number(text.replace(/\s/g, '').replace(',', '.')) * 100);
const euros = (cents) => (cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));

function methodForm(m) {
  const field = (label, name, value, extra = {}) => el('div', {},
    el('label', {}, label, el('input', { name, value, ...extra })));
  const check = (name, text, checked) => el('label', { className: 'check' },
    el('input', { type: 'checkbox', name, checked }), el('span', { textContent: text }));
  const zone = el('select', { name: 'zone' }, ...[['fr', 'France'], ['eu', 'Autres pays livrés'], ['all', 'Tous les pays']]
    .map(([value, textContent]) => el('option', { value, textContent })));
  zone.value = m?.zone || 'fr';
  const f = el('form', { className: 'panel methodForm' },
    el('div', { className: 'row' },
      field('Livreur', 'name', m?.name || '', { required: true, maxLength: 60 }),
      field('Prix (€)', 'price', euros(m?.price ?? null), { required: true, inputMode: 'decimal' }),
      field('Offerte dès (€)', 'freeFrom', euros(m?.freeFrom ?? null), { inputMode: 'decimal' }),
      el('div', {}, el('label', {}, 'Pays desservis', zone))),
    field('Description', 'description', m?.description || '', { maxLength: 160 }),
    check('relay', 'Livraison en point relais', !!m?.relay),
    check('active', 'Proposé aux clients', m ? m.active : true),
    el('button', { type: 'submit', textContent: m ? 'Enregistrer' : 'Ajouter ce livreur' }));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    run(async () => {
      const data = Object.fromEntries(new FormData(f));
      await api(m ? `/api/admin/shipping/${m.id}` : '/api/admin/shipping', m ? 'PUT' : 'POST', {
        name: data.name,
        description: data.description,
        price: toCents(data.price),
        freeFrom: data.freeFrom.trim() ? toCents(data.freeFrom) : null,
        relay: 'relay' in data,
        active: 'active' in data,
        zone: data.zone,
      });
      await loadMethods();
      show('Livraison mise à jour.', 'ok');
    });
  });
  return f;
}

async function loadMethods() {
  const methods = await api('/api/admin/shipping');
  $('methods').replaceChildren(...[...methods, null].map(methodForm));
}

$('new').addEventListener('click', () => open(null));
$('close').addEventListener('click', () => { show(''); close(); });

run(async () => {
  const { categories, finishes } = await config;
  for (const [select, entries] of [[form.category, categories], [form.material, finishes]]) {
    select.append(...Object.entries(entries).map(([value, textContent]) => el('option', { value, textContent })));
  }
  try {
    await load();
    await Promise.all([loadOrders(), loadMethods(), loadClaims(), loadInvoices()]);
  } catch (err) {
    if (err.status === 401) location.href = '/login.html';
    throw err;
  }
  edit(null);
});

// Navigation de l'espace client, tableau de bord, commandes, souhaits et adresses.
import { el, api, price, productCard } from './layout.js';
import { day, statusOf, orderActions } from './order-actions.js';
import { addressAssist } from './address.js';
import { bindCountry } from './countries.js';

const $ = (id) => document.getElementById(id);
const sections = [...document.querySelectorAll('[data-section]')];
let orders = [];
let filter = 'all';

function show(text, type = 'error') {
  $('msg').textContent = text;
  $('msg').className = text ? `msg ${type}` : 'msg';
}
const fail = (err) => show(err.message);

// « #reclamation-12 » ouvre la rubrique avec la commande 12 déjà choisie.
function route() {
  const [name, orderId] = location.hash.slice(1).split('-');
  // Les rubriques dépendent du rôle, connu après la réponse de /api/me.
  const role = ['role-admin', 'role-client'].find((c) => document.body.classList.contains(c));
  if (!role) return;
  const allowed = sections.filter((s) => !s.dataset.role || role === `role-${s.dataset.role}`);
  const current = allowed.find((s) => s.dataset.section === name) || allowed[0];
  for (const section of sections) section.hidden = section !== current;
  for (const a of document.querySelectorAll('.space-nav a')) {
    a.classList.toggle('active', a.hash === `#${current.dataset.section}`);
  }
  if (orderId) $('claimOrder').value = orderId;
}
window.addEventListener('hashchange', () => { show(''); route(); });

const FILTERS = {
  all: () => true,
  current: (o) => ['pending', 'paid', 'cancelling'].includes(o.status),
  shipped: (o) => o.status === 'shipped',
  cancelled: (o) => o.status === 'cancelled',
};

function orderCard(o) {
  return el('li', { className: 'panel order' },
    el('div', { className: 'order-head' },
      el('a', { href: `/commande.html?id=${o.id}`, textContent: `${o.reference} du ${day(o.createdAt)}` }),
      el('span', { className: `badge ${o.status}`, textContent: statusOf(o) }),
      el('strong', { textContent: price(o.total) })),
    el('p', { textContent: o.items.map((i) => `${i.qty} × ${i.name}${i.size ? ` (${i.size})` : ''}`).join(', ') }),
    o.tracking ? el('p', { className: 'hint', textContent: `${o.shipping.name} · suivi ${o.tracking}` }) : null,
    orderActions(o, {
      onError: fail,
      onChange: (updated) => {
        orders = orders.map((other) => (other.id === updated.id ? updated : other))
          .filter((other) => other.status !== 'cancelled' || other.refunded);
        renderOrders();
        show(updated.refunded ? 'Commande annulée, remboursement en cours vers votre carte.' : 'Commande mise à jour.', 'ok');
      },
    }));
}

function renderClaims(list) {
  $('claims').replaceChildren(...list.map((c) => el('li', { className: 'panel' },
    el('div', { className: 'order-head' },
      el('a', { href: `/commande.html?id=${c.orderId}`, textContent: `${c.reference} · ${day(c.createdAt)}` }),
      el('span', { className: `badge${c.status === 'done' ? ' shipped' : ''}`, textContent: c.status === 'done' ? 'Traitée' : 'En cours' })),
    el('p', { className: 'description', textContent: c.message }),
    ...c.replies.map((r) => el('p', { className: 'description reply', textContent: `Réponse du ${day(r.at)} :\n${r.text}` })))));
}

function renderClaimOrders() {
  const chosen = location.hash.split('-')[1] || $('claimOrder').value;
  $('claimOrder').replaceChildren(el('option', { value: '', textContent: 'Choisissez une commande' }),
    ...orders.map((o) => el('option', { value: o.id, textContent: `${o.reference} du ${day(o.createdAt)} · ${price(o.total)}` })));
  $('claimOrder').value = orders.some((o) => String(o.id) === chosen) ? chosen : '';
  $('claimForm').hidden = !orders.length;
  $('noClaimOrders').hidden = orders.length > 0;
}

function renderOrders() {
  renderClaimOrders();
  const list = orders.filter(FILTERS[filter]);
  $('orders').replaceChildren(...list.map(orderCard));
  $('noOrders').hidden = list.length > 0;
  const current = orders.filter(FILTERS.current).length;
  $('statOrders').textContent = orders.length;
  $('statCurrent').textContent = current;
  const [last] = orders;
  $('lastOrder').replaceChildren(last ? orderCard(last) : el('li', { className: 'hint', textContent: 'Aucune commande pour le moment.' }));
}

async function loadWishes() {
  const wishes = await api('/api/wishlist');
  const { items } = wishes.length ? await api(`/api/products?ids=${wishes.map((w) => w.id).join(',')}`) : { items: [] };
  $('statWishes').textContent = items.length;
  $('noWishes').hidden = items.length > 0;
  $('wishes').replaceChildren(...items.map((p) => el('div', {}, productCard(p),
    el('button', {
      type: 'button', className: 'secondary', textContent: 'Retirer',
      onclick: () => api(`/api/wishlist/${p.id}`, 'DELETE').then(loadWishes).catch(fail),
    }))));
}

const addressForm = $('addressForm');
addressAssist(addressForm);
let applyCountry = () => {};
function editAddress(a) {
  addressForm.reset();
  addressForm.dataset.id = a?.id || '';
  if (a) {
    for (const field of addressForm.elements) if (field.name && field.type !== 'checkbox') field.value = a[field.name] || '';
    addressForm.isDefault.checked = a.isDefault;
    addressForm.isBilling.checked = a.isBilling;
  }
  addressForm.countryCode.value = a?.countryCode || 'FR';
  applyCountry();
  $('addressTitle').textContent = a ? 'Modifier l’adresse' : 'Ajouter une adresse';
  $('addressCancel').hidden = !a;
}

function renderAddresses(list) {
  $('addresses').replaceChildren(...list.map((a) => el('li', { className: 'panel' },
    a.isDefault ? el('span', { className: 'badge', textContent: 'Livraison par défaut' }) : null,
    a.isBilling ? el('span', { className: 'badge', textContent: 'Facturation par défaut' }) : null,
    el('p', { className: 'description', textContent: [`${a.firstName} ${a.lastName}`, a.line1, a.line2,
      `${a.postalCode} ${a.city}`, a.countryCode !== 'FR' && a.country, a.phone].filter(Boolean).join('\n') }),
    el('div', { className: 'actions' },
      el('button', { type: 'button', className: 'secondary', textContent: 'Modifier', onclick: () => editAddress(a) }),
      el('button', {
        type: 'button', className: 'secondary', textContent: 'Supprimer',
        onclick: () => {
          if (!confirm('Supprimer cette adresse ?')) return;
          api(`/api/addresses/${a.id}`, 'DELETE').then((next) => { editAddress(); renderAddresses(next); }).catch(fail);
        },
      })))));
}

addressForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { id } = addressForm.dataset;
  try {
    const data = {
      ...Object.fromEntries(new FormData(addressForm)),
      isDefault: addressForm.isDefault.checked, isBilling: addressForm.isBilling.checked,
    };
    renderAddresses(await api(id ? `/api/addresses/${id}` : '/api/addresses', id ? 'PUT' : 'POST', data));
    editAddress();
    show('Adresse enregistrée.', 'ok');
  } catch (err) { fail(err); }
});
$('addressCancel').addEventListener('click', () => editAddress());

$('claimForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  show('');
  try {
    renderClaims(await api('/api/claims', 'POST', { orderId: Number($('claimOrder').value), message: $('claimMessage').value }));
    $('claimMessage').value = '';
    show('Réclamation envoyée. Nous vous répondrons ici et par e-mail.', 'ok');
  } catch (err) { fail(err); }
  button.disabled = false;
});

$('orderFilters').addEventListener('click', (e) => {
  if (!e.target.dataset.filter) return;
  filter = e.target.dataset.filter;
  for (const b of $('orderFilters').children) b.classList.toggle('active', b === e.target);
  renderOrders();
});

let loaded = false;
document.addEventListener('me', ({ detail: me }) => {
  $('greeting').textContent = `Bonjour ${me.firstName}`;
  document.body.classList.add(me.isAdmin ? 'role-admin' : 'role-client');
  route();
  if (loaded || me.needsCompletion) return;
  loaded = true;
  if (me.isAdmin) {
    import('/admin.js').catch(fail);
    return;
  }
  api('/api/orders').then((list) => { orders = list; renderOrders(); }).catch(fail);
  loadWishes().catch(fail);
  api('/api/claims').then(renderClaims).catch(fail);
  api('/api/shipping').then(({ countries }) => {
    applyCountry = bindCountry(addressForm.countryCode, addressForm.postalCode, countries);
    return api('/api/addresses').then(renderAddresses);
  }).catch(fail);
});

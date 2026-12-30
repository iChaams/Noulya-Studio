// En-tête, pied de page et fonctions partagées par toutes les pages.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

export async function api(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erreur.'), { status: res.status, code: data.code });
  return data;
}

export const config = api('/api/shop/config').catch(() => ({ categories: {}, finishes: {}, adsPreview: false }));
export const price = (cents) => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

const PENDING = 'maboutique-pending';
export const holdOrder = (id) => sessionStorage.setItem(PENDING, id);
export const forgetOrder = () => sessionStorage.removeItem(PENDING);

// Retour depuis la page de paiement : la commande abandonnée est annulée et son stock libéré.
export async function releaseOrder(id = sessionStorage.getItem(PENDING)) {
  if (!id) return false;
  forgetOrder();
  await api(`/api/orders/${encodeURIComponent(id)}/cancel`, 'POST').catch(() => {});
  return true;
}

// Le panier reste dans le navigateur : aucune donnée envoyée tant qu'il n'y a pas de commande.
const CART = 'maboutique-cart';
export function cart() {
  try {
    const items = JSON.parse(localStorage.getItem(CART));
    return Array.isArray(items) ? items.filter((i) => Number.isInteger(i?.id) && Number.isInteger(i.qty) && i.qty > 0) : [];
  } catch {
    return [];
  }
}
const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attributes, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
// Panier dessiné au trait quand il est vide, plein avec le nombre d'articles sinon.
const cartNumber = svg('text', { x: 21, y: 19.5, 'text-anchor': 'middle' });
const cartLink = el('a', { className: 'cart-link', href: '/panier.html' });
cartLink.append(svg('svg', { viewBox: '0 0 36 32', width: 36, height: 32, 'aria-hidden': 'true' },
  svg('path', { class: 'cart-handle', d: 'M1.5 2h5l2.5 5' }),
  svg('path', { class: 'cart-basket', d: 'M9 7h26l-3.5 17H13z' }),
  svg('circle', { class: 'cart-wheel', cx: 15, cy: 29, r: 2.2 }),
  svg('circle', { class: 'cart-wheel', cx: 29, cy: 29, r: 2.2 }),
  cartNumber));

function updateCartCount() {
  const count = cart().reduce((n, i) => n + i.qty, 0);
  cartNumber.textContent = count > 99 ? '99+' : count || '';
  cartLink.classList.toggle('full', count > 0);
  cartLink.title = count ? `Panier : ${count} article${count > 1 ? 's' : ''}` : 'Panier vide';
  cartLink.ariaLabel = cartLink.title;
}
export function saveCart(items) {
  localStorage.setItem(CART, JSON.stringify(items));
  updateCartCount();
}

export function productImage(product) {
  return el('img', { src: product.images[0]?.url || `/art-${product.category}.svg`, alt: product.name, loading: 'lazy' });
}

export const productCard = (p) => el('a', { className: 'card', href: `/produit.html?id=${p.id}` },
  productImage(p),
  el('span', { className: 'card-name', textContent: p.name }),
  el('span', { className: 'card-price', textContent: price(p.price) }),
  p.stock ? null : el('span', { className: 'tag', textContent: 'Épuisé' }));

// Emplacements publicitaires réservés : vides tant qu'AdSense n'est pas configuré, visibles seulement en aperçu.
config.then(({ adsPreview }) => {
  if (!adsPreview) return;
  for (const slot of document.querySelectorAll('.ad')) {
    slot.append(el('span', { textContent: 'Publicité (emplacement réservé)' }));
    slot.hidden = false;
  }
});

const link = (href, textContent) => el('a', { href, textContent });

// Disposition de l'en-tête : position, menu et place de chaque élément.
const ENTETE = {"position":"haut","menu":"visible","largeur":"moyenne","fixe":false,"elements":[{"id":"marque","ligne":1,"position":"gauche","visible":true},{"id":"recherche","ligne":1,"position":"centre","visible":true},{"id":"compte","ligne":1,"position":"droite","visible":true},{"id":"panier","ligne":1,"position":"droite","visible":true},{"id":"menu","ligne":2,"position":"centre","visible":true}],"liens_masques":[]};
const shown = (key) => !ENTETE.liens_masques.includes(key);

// Dernier rôle et dernier menu connus, réappliqués avant l'affichage pour éviter les à-coups.
// Simple confort visuel : les droits sont toujours vérifiés par le serveur.
const STATE = 'maboutique-nav';
function remembered() {
  try {
    return JSON.parse(localStorage.getItem(STATE)) || {};
  } catch {
    return {};
  }
}
const remember = (change) => localStorage.setItem(STATE, JSON.stringify({ ...remembered(), ...change }));
const saved = remembered();

const base = [shown('accueil') && link('/', 'Accueil'), shown('catalogue') && link('/catalogue.html', 'Catalogue')].filter(Boolean);
const PAGES_AJOUTEES = [];
const extra = [shown('presentation') && link('/maison.html', 'La Maison'), ...PAGES_AJOUTEES.map(([href, titre]) => link(href, titre)),
  shown('contact') && link('/contact.html', 'Contact')].filter(Boolean);
const nav = el('nav', { className: 'nav' }, ...base, ...extra);
function showCategories({ categories, menu }) {
  const listed = shown('categories') ? Object.entries(categories).filter(([key]) => menu.includes(key)) : [];
  nav.replaceChildren(...base, ...listed.map(([key, label]) => link(`/catalogue.html?category=${key}`, label)), ...extra);
}
if (saved.menu) showCategories(saved);
else nav.classList.add('pending');
config.then(({ categories, menu }) => {
  if (menu) {
    showCategories({ categories, menu });
    remember({ categories, menu });
  }
  nav.classList.remove('pending');
});

// Vitrine : ni compte, ni panier, ni cookie optionnel.
const showShowcase = (showcase) => document.body.classList.toggle('showcase', !!showcase);
showShowcase(saved.showcase);

// Sur les pages de connexion, le rôle va changer : on l'oublie.
const signingIn = ['login', 'register', 'verify', 'reset', 'forgot', 'email'].includes(document.body.dataset.page);
function setRole(role) {
  document.body.classList.remove('role-pending');
  document.body.classList.toggle('role-admin', role === 'admin');
  document.body.classList.toggle('role-client', role === 'client');
}
if (signingIn) remember({ role: undefined });
if (saved.role && !signingIn) setRole(saved.role);
else document.body.classList.add('role-pending');

const search = el('form', { className: 'search', action: '/catalogue.html', role: 'search' },
  el('input', { type: 'search', name: 'q', placeholder: 'Rechercher un article', ariaLabel: 'Rechercher', maxLength: 80 }));

const header = el('header', {
  className: `site-header pos-${ENTETE.position} menu-${ENTETE.menu} largeur-${ENTETE.largeur}${ENTETE.fixe ? ' fixe' : ''}`,
});
const account = (child) => el('div', { className: saved.showcase === false ? 'account' : 'account pending' }, child);
const menuButton = ENTETE.menu === 'visible' ? null : el('button', {
  type: 'button',
  className: 'menu-btn',
  textContent: 'Menu',
  ariaExpanded: 'false',
  onclick: () => { menuButton.ariaExpanded = String(header.classList.toggle('menu-ouvert')); },
});
const parts = {
  marque: el('a', { className: 'brand', href: '/', ariaLabel: 'Maboutique' }, el('img', { src: '/logo.svg', alt: '' }),
    el('span', { className: 'brand-name', textContent: 'Maboutique' })),
  recherche: search,
  compte: account(link('/profile.html', 'Espace client')),
  panier: account(cartLink),
  menu: el('div', { className: 'menu' }, menuButton, nav),
};
// Les panneaux sont des conteneurs vides qui accueillent d'autres éléments.
for (const e of ENTETE.elements.filter((x) => x.id.startsWith('boite-'))) {
  parts[e.id] = el('div', {
    className: `boite sens-${e.sens || 'rangee'} j-${e.justifier || 'debut'} a-${e.aligner || 'centre'}`,
  });
}
for (const { id, largeur, hauteur } of ENTETE.elements) {
  parts[id].dataset.entete = id;
  if (largeur) parts[id].classList.add(`larg-${largeur}`);
  if (hauteur) parts[id].classList.add(`haut-${hauteur}`);
}
// Un élément ancré (« côté:cible ») se place contre sa cible au lieu de suivre sa ligne et sa position.
function assemble({ id, visible }) {
  const [left, right, above, below, inside] = ['gauche', 'droite', 'dessus', 'dessous', 'dedans']
    .map((side) => ENTETE.elements.filter((e) => e.ancre === `${side}:${id}`).map(assemble).filter(Boolean));
  if (visible && id.startsWith('boite-')) parts[id].append(...inside);
  const self = visible ? [parts[id]] : [];
  if (!(left.length || right.length || above.length || below.length)) return self[0];
  const row = el('div', { className: 'ancre-rang' }, ...left, ...self, ...right);
  return el('div', { className: 'ancre-pile' }, ...above, row, ...below);
}
const roots = ENTETE.elements.filter((e) => !e.ancre).map((e) => ({ ...e, node: assemble(e) })).filter((e) => e.node);
for (const line of [1, 2, 3]) {
  const items = roots.filter((e) => e.ligne === line);
  if (!items.length) continue;
  // Un menu seul sur sa ligne occupe toute la largeur.
  if (items.length === 1 && items[0].node === parts.menu) {
    parts.menu.classList.add('seul', `al-${items[0].position}`);
    header.append(parts.menu);
    continue;
  }
  const zones = ['gauche', 'centre', 'droite'].map((side) => el('div', { className: `zone zone-${side}` },
    ...items.filter((e) => e.position === side).map((e) => e.node)));
  header.append(el('div', { className: items.some((e) => e.position === 'centre') ? 'rang' : 'rang sans-centre' }, ...zones));
}
const annonce = document.querySelector('body > .annonce');
if (annonce) annonce.after(header);
else document.body.prepend(header);

const legal = (href, textContent) => el('a', { href, textContent, target: '_blank' });
document.body.append(el('footer', { className: 'site-footer' },
  link('/maison.html', 'La Maison'), link('/contact.html', 'Contact'),
  legal('/mentions-legales', 'Mentions légales'),
  legal('/conditions', 'Conditions d’utilisation'), legal('/cgv', 'Conditions de vente'),
  legal('/confidentialite', 'Confidentialité')));

document.head.append(el('link', { rel: 'icon', type: 'image/svg+xml', href: '/logo.svg' }));

updateCartCount();
window.addEventListener('storage', updateCartCount);

// Un administrateur ne commande pas : le serveur le refuse, l'interface ne le propose pas.
function loadRole() {
  api('/api/me').then((me) => (me.isAdmin ? 'admin' : 'client'), (err) => (err.status === 401 ? 'anonymous' : null))
    .then((role) => {
      if (!role) {
        document.body.classList.remove('role-pending');
        return;
      }
      setRole(role);
      if (!signingIn) remember({ role });
      if (role === 'admin' && ['cart', 'checkout'].includes(document.body.dataset.page)) location.replace('/profile.html');
    });
}

// Consentement : le choix est gardé 6 mois. Tout futur script publicitaire ou de mesure doit vérifier consented().
const CONSENT = 'maboutique-consent';
const CONSENT_TTL = 182 * 24 * 3600 * 1000;
function consent() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT));
    return Date.now() - saved.at < CONSENT_TTL ? saved : null;
  } catch {
    return null;
  }
}
export const consented = () => consent()?.accepted === true;

function askConsent() {
  if (document.querySelector('.consent')) return;
  const choice = (textContent, accepted) => el('button', {
    type: 'button',
    className: 'secondary',
    textContent,
    onclick: () => {
      localStorage.setItem(CONSENT, JSON.stringify({ accepted, at: Date.now() }));
      box.remove();
    },
  });
  const box = el('section', { className: 'consent', ariaLabel: 'Cookies' },
    el('p', {}, 'Les cookies obligatoires sont toujours actifs. Acceptez-vous les optionnels (publicité) ? ',
      legal('/confidentialite', 'En savoir plus')),
    el('div', {}, choice('Refuser', false), choice('Accepter', true)));
  document.body.append(box);
}
config.then(({ showcase }) => {
  showShowcase(showcase);
  remember({ showcase: !!showcase });
  for (const part of [parts.compte, parts.panier]) part.classList.remove('pending');
  const footer = document.querySelector('.site-footer');
  if (showcase) {
    for (const a of footer.querySelectorAll('a[href="/conditions"], a[href="/cgv"]')) a.remove();
    return;
  }
  loadRole();
  footer.append(
    el('a', { href: '#', textContent: 'Cookies', onclick: (event) => { event.preventDefault(); askConsent(); } }));
  if (!consent()) askConsent();
});

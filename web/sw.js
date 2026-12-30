// Sert l'aperçu depuis le navigateur : pages rangées par le générateur et boutique de démonstration.
// Chaque visiteur a les siennes, le serveur n'en garde rien.
const PREFIXE = '/preview/';
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml', json: 'application/json', txt: 'text/plain; charset=utf-8', png: 'image/png',
  jpg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2', ico: 'image/x-icon',
};
// Comme en production : aucun script en ligne, même venant d'une image SVG envoyée.
const CSP = "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

addEventListener('install', () => skipWaiting());
addEventListener('fetch', (event) => {
  if (new URL(event.request.url).origin === location.origin) event.respondWith(aiguiller(event));
});

const dansApercu = (adresse) => Boolean(adresse) && new URL(adresse).pathname.startsWith(PREFIXE);

// La boutique utilise des adresses absolues (« /style.css », « /catalogue.html ») : elles restent
// dans l'aperçu quand elles viennent d'une page de l'aperçu.
async function aiguiller({ request, clientId }) {
  const url = new URL(request.url);
  const chemin = url.pathname.startsWith(PREFIXE) ? url.pathname.slice(PREFIXE.length - 1) : url.pathname;
  if (chemin.startsWith('/__')) return fetch(request);
  if (request.mode === 'navigate') {
    if (url.pathname.startsWith(PREFIXE)) return repondre(request, url, chemin);
    return dansApercu(request.referrer) ? Response.redirect(`${PREFIXE}${chemin.slice(1)}${url.search}`) : fetch(request);
  }
  const client = clientId && await clients.get(clientId);
  return client && dansApercu(client.url) ? repondre(request, url, chemin) : fetch(request);
}

const reponse = (corps, type, code = 200) => new Response(corps, {
  status: code,
  headers: {
    'Content-Type': type, 'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  },
});
const json = (donnees, code) => reponse(JSON.stringify(donnees), TYPES.json, code);

async function repondre(requete, url, chemin) {
  const cache = await caches.open('apercu');
  if (chemin.startsWith('/api/')) {
    if (requete.method !== 'GET') return json({ error: 'Aperçu : action désactivée.' }, 403);
    const donnees = await cache.match(`${PREFIXE}__donnees`);
    return donnees ? demo(await donnees.json(), chemin, url.searchParams) : json({ error: 'Aperçu expiré.' }, 404);
  }
  let fichier = chemin === '/' ? 'index.html' : chemin.slice(1);
  if (!fichier.slice(fichier.lastIndexOf('/') + 1).includes('.')) fichier += '.html';
  const trouve = await cache.match(PREFIXE + fichier);
  if (!trouve) return reponse('Page absente de l’aperçu.', TYPES.txt, 404);
  return reponse(await trouve.blob(), TYPES[fichier.split('.').pop()] || 'application/octet-stream');
}

// De quoi remplir les grandes sélections : 24 articles par catégorie, servis par 12 comme en vrai.
function produits({ categories, finitions }) {
  const teintes = Object.keys(finitions);
  return Array.from({ length: 24 }, (_, n) => n + 1).flatMap((j) => Object.entries(categories)
    .map(([cle, titre], i) => ({
      id: (i + 1) * 100 + j, name: `${titre} — exemple ${j}`, category: cle, material: teintes[(i + j) % teintes.length],
      stones: '', description: 'Article de démonstration, visible uniquement dans l’aperçu.',
      price: 1900 + 500 * ((i + 3 * j) % 17), stock: 3, featured: true, images: [], sizes: [],
    })));
}

function demo(c, chemin, requete) {
  if (chemin === '/api/shop/config') {
    return json({ categories: c.categories, material: c.matiere, finishes: c.finitions, menu: Object.keys(c.categories),
      showcase: false, adsPreview: true });
  }
  if (chemin === '/api/products') {
    let choix = produits(c);
    for (const cle of ['category', 'material']) {
      if (requete.get(cle)) choix = choix.filter((p) => p[cle] === requete.get(cle));
    }
    if (requete.get('ids')) {
      const ids = requete.get('ids').split(',');
      choix = choix.filter((p) => ids.includes(String(p.id)));
    }
    const tri = requete.get('sort') || 'new';
    if (tri.startsWith('price')) choix.sort((a, b) => (tri === 'price-desc' ? b.price - a.price : a.price - b.price));
    const page = Math.max(1, Number.parseInt(requete.get('page'), 10) || 1);
    return json({ items: choix.slice(12 * (page - 1), 12 * page), total: choix.length, page,
      pages: Math.max(1, Math.ceil(choix.length / 12)) });
  }
  if (chemin.startsWith('/api/products/')) {
    const tous = produits(c);
    return json(tous.find((p) => String(p.id) === chemin.split('/').pop()) || tous[0]);
  }
  if (chemin === '/api/shipping') {
    return json({ enabled: false, relayFinder: false, methods: [], countries: [], country: 'FR' });
  }
  if (chemin === '/api/providers') return json([]);
  return json({ error: 'Non connecté.' }, 401);
}

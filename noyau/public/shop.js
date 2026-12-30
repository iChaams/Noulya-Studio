import { el, api, config, price, cart, saveCart, productCard, productImage, releaseOrder } from './layout.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// Une ligne sans taille valide sur un article à tailles n'a aucun stock.
const stockFor = (p, size) => (p.sizes.length ? p.sizes.find((s) => s.size === size)?.stock || 0 : p.stock);

function fill(box, products, empty) {
  box.replaceChildren(...(products.length ? products.map(productCard) : [el('p', { className: 'empty', textContent: empty })]));
}

const options = (select, entries) =>
  select.append(...Object.entries(entries).map(([value, textContent]) => el('option', { value, textContent })));

const pages = {
  async home() {
    const { items } = await api('/api/products?sort=new');
    fill($('featured'), items.slice(0, 8), 'Nos créations arrivent bientôt.');
  },

  async catalogue() {
    const { categories, finishes } = await config;
    // Changer de catégorie conserve la recherche et les filtres en cours.
    const selected = Object.hasOwn(categories, params.get('category')) ? params.get('category') : '';
    $('categories').append(...[['', 'Tous'], ...Object.entries(categories)].map(([key, label]) => {
      const next = new URLSearchParams(params);
      next.delete('page');
      if (key) next.set('category', key);
      else next.delete('category');
      const tile = el('a', { className: 'tile', href: next.size ? `/catalogue.html?${next}` : '/catalogue.html' },
        el('img', { src: key ? `/art-${key}.svg` : '/logo.svg', alt: '' }), label);
      if (key === selected) tile.setAttribute('aria-current', 'page');
      return tile;
    }));
    const form = $('filters');
    options(form.material, finishes);
    for (const field of form.elements) if (field.name) field.value = params.get(field.name) || field.value;
    // Un changement de filtre relance la recherche à la première page.
    form.addEventListener('change', () => form.requestSubmit());
    $('title').textContent = categories[params.get('category')] || 'Catalogue';

    const { items, total, page, pages: count } = await api(`/api/products?${params}`);
    $('total').textContent = `${total} article${total > 1 ? 's' : ''}`;
    fill($('results'), items, 'Aucun article ne correspond à votre recherche.');
    const goTo = (n, textContent) => {
      const next = new URLSearchParams(params);
      next.set('page', n);
      return el('a', { href: `?${next}`, textContent });
    };
    if (page > 1) $('pager').append(goTo(page - 1, '← Précédent'));
    if (count > 1) $('pager').append(el('span', { textContent: `${page} / ${count}` }));
    if (page < count) $('pager').append(goTo(page + 1, 'Suivant →'));
  },

  async product() {
    const { categories, material, finishes, showcase } = await config;
    $('soon').hidden = !showcase;
    let p;
    try {
      p = await api(`/api/products/${encodeURIComponent(params.get('id'))}`);
    } catch (err) {
      $('name').textContent = err.status === 404 ? 'Article introuvable' : err.message;
      $('details').hidden = true;
      return;
    }
    document.title = `${p.name} – Maboutique`;
    $('name').textContent = p.name;
    $('price').textContent = price(p.price);
    $('description').textContent = p.description;
    const facts = [['Catégorie', categories[p.category]], ['Matière', material], ['Finition', finishes[p.material]], ['Détails', p.stones]];
    for (const [term, value] of facts) {
      if (value) $('facts').append(el('dt', { textContent: term }), el('dd', { textContent: value }));
    }

    const main = productImage(p);
    main.loading = 'eager';
    $('gallery').append(main);
    if (p.images.length > 1) {
      $('gallery').append(el('div', { className: 'thumbs' }, ...p.images.map((image, i) => el('button', {
        type: 'button', ariaLabel: `Photo ${i + 1}`, onclick: () => { main.src = image.url; },
      }, el('img', { src: image.url, alt: '' })))));
    }

    const wish = $('wish');
    let wished = false;
    const showWish = () => {
      wish.textContent = wished ? '♥ Dans ma liste de souhaits' : '♡ Ajouter à ma liste de souhaits';
      wish.setAttribute('aria-pressed', wished);
    };
    // Visiteur non connecté : la requête échoue et le clic mène à la connexion.
    if (!showcase) api('/api/wishlist').then((list) => { wished = list.some((w) => w.id === p.id); showWish(); }).catch(() => {});
    wish.addEventListener('click', async () => {
      try {
        await api(`/api/wishlist/${p.id}`, wished ? 'DELETE' : 'PUT');
        wished = !wished;
        showWish();
      } catch (err) {
        if (err.status === 401) location.href = '/login.html';
        $('msg').textContent = err.message;
        $('msg').className = 'msg error';
      }
    });

    const add = $('add');
    const select = $('size');
    if (p.sizes.length) {
      $('sizeBox').hidden = false;
      $('sizeGuide').hidden = p.category !== 'collections';
      select.append(...p.sizes.map((s) => el('option', {
        value: s.size, textContent: s.stock ? s.size : `${s.size} (épuisée)`, disabled: !s.stock,
      })));
    }
    add.disabled = !p.stock;
    if (!p.stock) add.textContent = 'Épuisé';
    add.addEventListener('click', () => {
      const size = p.sizes.length ? select.value : undefined;
      if (size === '') {
        $('msg').textContent = 'Choisissez une taille.';
        $('msg').className = 'msg error';
        return;
      }
      const stock = stockFor(p, size);
      const items = cart();
      const line = items.find((i) => i.id === p.id && i.size === size);
      if (line) line.qty = Math.min(stock, line.qty + 1);
      else items.push({ id: p.id, size, qty: 1 });
      saveCart(items);
      $('msg').textContent = 'Ajouté au panier.';
      $('msg').className = 'msg ok';
    });

    const { items } = await api(`/api/products?category=${p.category}`);
    const related = items.filter((i) => i.id !== p.id).slice(0, 4);
    if (related.length) {
      $('related').hidden = false;
      fill($('relatedItems'), related);
    }
  },

  async cart() {
    // Avant de lire le stock : la réservation d'un paiement abandonné ferait paraître l'article épuisé.
    await releaseOrder();
    const render = async () => {
      const lines = cart();
      const { items } = lines.length
        ? await api(`/api/products?ids=${[...new Set(lines.map((l) => l.id))].join(',')}`) : { items: [] };
      // Les articles retirés du catalogue ou épuisés sortent du panier ; les prix viennent toujours du serveur.
      const kept = lines.flatMap((l) => {
        const product = items.find((p) => p.id === l.id);
        const stock = product ? stockFor(product, l.size) : 0;
        return stock ? [{ product, size: l.size, stock, qty: Math.min(l.qty, stock) }] : [];
      });
      const toLine = (l) => ({ id: l.product.id, size: l.size, qty: l.qty });
      saveCart(kept.map(toLine));
      const change = (id, size, qty) => {
        saveCart(cart().flatMap((l) => (l.id !== id || l.size !== size ? [l] : qty > 0 ? [{ id, size, qty }] : [])));
        render();
      };

      $('lines').replaceChildren(...kept.map(({ product: p, size, stock, qty }) => {
        const label = size ? `${p.name} – taille ${size}` : p.name;
        return el('li', {},
          productImage(p),
          el('a', { href: `/produit.html?id=${p.id}`, textContent: label }),
          el('input', {
            type: 'number', min: 1, max: stock, value: qty, ariaLabel: `Quantité de ${label}`,
            onchange: (e) => change(p.id, size, Math.min(stock, Math.max(1, Math.trunc(e.target.value) || 1))),
          }),
          el('strong', { textContent: price(p.price * qty) }),
          el('button', { type: 'button', className: 'secondary', textContent: 'Retirer', onclick: () => change(p.id, size, 0) }));
      }));
      $('empty').hidden = kept.length > 0;
      $('summary').hidden = !kept.length;
      $('total').textContent = price(kept.reduce((sum, l) => sum + l.product.price * l.qty, 0));
    };
    await render();
  },
};

pages[document.body.dataset.page]?.().catch((err) => {
  const msg = $('msg');
  if (msg) { msg.textContent = err.message; msg.className = 'msg error'; }
});

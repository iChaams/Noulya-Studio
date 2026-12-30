// Blocs ajoutés avec le générateur : grilles de produits, tuiles de catégories et animations d'entrée.
import { el, api, config, productCard } from './layout.js';

// L'API sert 12 articles par page : on en demande autant que nécessaire.
async function produits({ nombre, categorie, tri }) {
  const trouves = [];
  for (let page = 1; ; page += 1) {
    const params = new URLSearchParams({ sort: tri, page });
    if (categorie) params.set('category', categorie);
    const { items, pages } = await api(`/api/products?${params}`);
    trouves.push(...items);
    if (trouves.length >= Number(nombre) || page >= pages || !items.length) return trouves.slice(0, Number(nombre));
  }
}

for (const boite of document.querySelectorAll('[data-produits]')) {
  produits(boite.dataset).then((items) => boite.replaceChildren(...(items.length ? items.map(productCard)
    : [el('p', { className: 'empty', textContent: 'Nos créations arrivent bientôt.' })])))
    .catch(() => boite.replaceChildren(el('p', { className: 'empty', textContent: 'Articles indisponibles.' })));
}

config.then(({ categories }) => {
  for (const boite of document.querySelectorAll('[data-categories]')) {
    boite.replaceChildren(...Object.entries(categories).map(([cle, nom]) => el('a', { className: 'tile', href: `/catalogue.html?category=${cle}` },
      el('img', { src: `/art-${cle}.svg`, alt: '' }), nom)));
  }
});

const animes = document.querySelectorAll('.bloc[class*=" a-"]');
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observateur = new IntersectionObserver((entrees) => {
    for (const { target, isIntersecting } of entrees) {
      if (!isIntersecting) continue;
      target.classList.add('vu');
      observateur.unobserve(target);
    }
  }, { threshold: 0.12 });
  for (const bloc of animes) {
    bloc.classList.add('attend');
    observateur.observe(bloc);
  }
}

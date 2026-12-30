// Aperçu uniquement : modes « blocs » et « animations ». Chargé avant selection.js pour passer en premier.
(() => {
  if (window === parent) return;
  const INTERFACE = [location.origin];
  const NOMS = { h1: 'Grand titre', h2: 'Titre', h3: 'Sous-titre', p: 'Texte', a: 'Lien', img: 'Image', section: 'Section',
    div: 'Zone', header: 'En-tête', footer: 'Pied de page', main: 'Contenu', article: 'Article', form: 'Formulaire',
    button: 'Bouton', ul: 'Liste', li: 'Élément de liste', nav: 'Menu', span: 'Mot', input: 'Champ', svg: 'Icône',
    aside: 'Encart', details: 'Volet', summary: 'Question', blockquote: 'Avis' };
  // Classes passagères ou issues des réglages : elles ne désignent pas un élément de façon durable.
  const VOLATILES = /^(masque-apercu|texte-repere|vu|attend|(col|disposition|taille|forme|carte|survol|l|e|f|t|h|depot)-.*)$/;
  const COULEUR = '#7c3aed';
  let origine;
  let mode = 'detail';
  let section = '';
  let cible = '';
  let glisse;

  const style = document.createElement('style');
  style.textContent = `.sel-survol { outline:2px dashed ${COULEUR} !important; outline-offset:-2px; }
    .sel-choisi { outline:3px solid ${COULEUR} !important; outline-offset:-3px; }
    .sel-avant { box-shadow:0 -6px 0 ${COULEUR} !important; } .sel-apres { box-shadow:0 6px 0 ${COULEUR} !important; }
    .sel-gauche { box-shadow:-6px 0 0 ${COULEUR} !important; } .sel-droite { box-shadow:6px 0 0 ${COULEUR} !important; }
    .outils-blocs { position:absolute; z-index:99999; display:flex; gap:4px; align-items:center; padding:5px 8px; border-radius:10px; background:#1f2430; color:#fff; box-shadow:0 6px 20px rgba(0,0,0,.35); font:13px/1 system-ui, sans-serif; text-transform:none; letter-spacing:0; }
    .outils-blocs button { all:unset; cursor:pointer; padding:6px 9px; border-radius:6px; background:#343b4d; color:#fff; }
    .outils-blocs button:hover { background:${COULEUR}; }`;
  document.head.append(style);

  const envoyer = (message) => origine && parent.postMessage(message, origine);
  const compte = (selecteur) => document.querySelectorAll(selecteur).length;
  const sections = () => [...document.querySelectorAll('[data-section]')];
  const laSection = (id) => sections().find((n) => n.dataset.section === id);

  function classes(n) {
    return [...n.classList].filter((c) => !c.startsWith('sel-') && !VOLATILES.test(c) && /^[\w-]+$/.test(c));
  }

  function simple(n, rang = true) {
    if (n === document.body) return 'body';
    if (/^[\w-]+$/.test(n.id)) return `#${n.id}`;
    const siennes = classes(n);
    const bloc = siennes.find((c) => c.startsWith('b-'));
    if (bloc) return `.${bloc}`;
    let texte = n.tagName.toLowerCase() + siennes.slice(0, 2).map((c) => `.${c}`).join('');
    if (!rang) return texte;
    const freres = [...n.parentElement.children];
    if (freres.filter((x) => x.tagName === n.tagName && siennes.every((c) => x.classList.contains(c))).length > 1) {
      texte += `:nth-of-type(${freres.filter((x) => x.tagName === n.tagName).indexOf(n) + 1})`;
    }
    return texte;
  }

  // Sélecteur court qui ne désigne que cet élément.
  function unique(n) {
    let selecteur = simple(n);
    for (let a = n.parentElement; a && a !== document.body && compte(selecteur) > 1; a = a.parentElement) {
      const essai = `${simple(a)} ${selecteur}`;
      if (compte(essai) < compte(selecteur)) selecteur = essai;
    }
    if (compte(selecteur) === 1) return selecteur;
    const chemin = [];
    for (let a = n; a !== document.body; a = a.parentElement) chemin.unshift(simple(a));
    return ['body', ...chemin].join(' > ');
  }

  function portees(n) {
    const liste = [{ nom: 'Cet élément seulement', cible: unique(n) }];
    // Premier niveau qui se répète : les articles d'une grille, les liens d'un menu…
    let r = n;
    const suite = [];
    while (r !== document.body) {
      const forme = simple(r, false);
      if ([...r.parentElement.children].filter((x) => simple(x, false) === forme).length > 1) break;
      suite.unshift(simple(r));
      r = r.parentElement;
    }
    if (r !== document.body) {
      liste.push({
        nom: r === n ? 'Lui et ses voisins semblables' : 'Le même dans chaque article voisin',
        cible: [`${unique(r.parentElement)} > ${simple(r, false)}`, ...suite].join(' > '),
      });
    }
    const partout = simple(n, false);
    if (partout[0] !== '#') liste.push({ nom: 'Tous les éléments de ce type sur la page', cible: partout });
    if (n.children.length > 1) liste.push({ nom: 'Chacun des éléments qu’il contient', cible: `${unique(n)} > *` });
    const vues = new Set();
    return liste.map((o) => ({ ...o, nombre: compte(o.cible) }))
      .filter((o) => o.nombre && !vues.has(o.nombre + o.nom) && vues.add(o.nombre + o.nom));
  }

  function nom(n) {
    const type = n.classList.contains('card') ? 'Article' : n.classList.contains('grid') ? 'Grille d’articles'
      : n.classList.contains('bloc') ? 'Bloc' : NOMS[n.tagName.toLowerCase()] || n.tagName.toLowerCase();
    const texte = (n.tagName === 'IMG' ? n.alt : n.textContent).replace(/\s+/g, ' ').trim();
    return texte ? `${type} « ${texte.slice(0, 30)}${texte.length > 30 ? '…' : ''} »` : type;
  }

  let elementAnime;
  function choisirElement(n) {
    for (const x of document.querySelectorAll('.sel-choisi')) x.classList.remove('sel-choisi');
    elementAnime = n;
    if (!n) {
      cible = '';
      envoyer({ type: 'cible', options: [] });
      return;
    }
    const options = portees(n);
    cible = options[0].cible;
    n.classList.add('sel-choisi');
    envoyer({ type: 'cible', nom: nom(n), options, commun: Boolean(n.closest('header, footer')) });
  }

  // Barre d'outils du bloc choisi.
  const outils = document.createElement('div');
  outils.className = 'outils-blocs';

  function montrer() {
    outils.remove();
    for (const x of document.querySelectorAll('.sel-choisi')) x.classList.remove('sel-choisi');
    if (mode === 'animer' && cible) {
      try {
        for (const n of document.querySelectorAll(cible)) n.classList.add('sel-choisi');
      } catch { /* sélecteur d'une autre page */ }
      return;
    }
    const n = mode === 'blocs' && laSection(section);
    if (!n) return;
    n.classList.add('sel-choisi');
    const bouton = (texte, titre, action) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = texte;
      b.title = titre;
      b.addEventListener('click', () => envoyer({ type: 'section-action', id: section, action }));
      return b;
    };
    outils.replaceChildren(bouton('▲', 'Monter', 'monter'), bouton('▼', 'Descendre', 'descendre'),
      bouton('＋', 'Ajouter un bloc en dessous', 'ajouter'), bouton('⧉', 'Dupliquer', 'dupliquer'),
      bouton('👁', 'Masquer ou afficher', 'masquer'), bouton('🗑', 'Supprimer', 'supprimer'));
    document.body.append(outils);
    const r = n.getBoundingClientRect();
    const dessus = r.top + scrollY - outils.offsetHeight - 4;
    outils.style.top = `${dessus > 0 ? dessus : r.top + scrollY + 6}px`;
    outils.style.left = `${Math.max(4, Math.min(r.right + scrollX - outils.offsetWidth, innerWidth - outils.offsetWidth - 20))}px`;
  }

  addEventListener('message', ({ origin, data }) => {
    if (!INTERFACE.includes(origin) || data.mode === undefined) return;
    origine = origin;
    mode = data.mode;
    if (data.remonter) {
      const n = elementAnime?.isConnected ? elementAnime : document.querySelector(data.cible);
      if (n && n !== document.body && n.parentElement !== document.body) choisirElement(n.parentElement);
      return;
    }
    section = data.section || '';
    cible = data.cible || '';
    if (cible && !elementAnime?.isConnected) {
      try {
        elementAnime = document.querySelector(cible);
      } catch { /* sélecteur d'une autre page */ }
    }
    for (const n of sections()) n.draggable = mode === 'blocs';
    for (const n of document.querySelectorAll('.sel-survol')) n.classList.remove('sel-survol');
    montrer();
    setTimeout(montrer, 900);
    if (data.voir) (mode === 'blocs' ? laSection(section) : null)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  const stop = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const horsOutils = (t) => !t.closest?.('.outils-blocs, [contenteditable]');
  // En mode blocs, l'en-tête garde les réglages habituels.
  const concerne = (t) => mode === 'animer' || (mode === 'blocs' && !t.closest('header, [data-entete]'));

  addEventListener('click', (event) => {
    const t = event.target;
    if (mode === 'detail' || !horsOutils(t)) {
      if (t.closest?.('.outils-blocs')) event.stopPropagation();
      return;
    }
    if (!concerne(t)) return;
    if (!t.closest('.menu-btn, summary')) stop(event);
    else event.stopImmediatePropagation();
    if (mode === 'animer') {
      choisirElement(t === document.body || t === document.documentElement ? null : t.closest('svg') || t);
      return;
    }
    section = t.closest('[data-section]')?.dataset.section || '';
    montrer();
    envoyer({ type: 'section', id: section });
  }, true);

  addEventListener('mouseover', (event) => {
    if (!concerne(event.target) || !horsOutils(event.target)) return;
    event.stopImmediatePropagation();
    const n = mode === 'animer' ? event.target : event.target.closest('[data-section]');
    for (const x of document.querySelectorAll('.sel-survol')) x.classList.remove('sel-survol');
    if (n && n !== document.body) n.classList.add('sel-survol');
  }, true);

  addEventListener('dblclick', (event) => {
    if (mode === 'detail' || !horsOutils(event.target) || !concerne(event.target)) return;
    stop(event);
    const champ = event.target.closest('[data-champ]');
    if (!champ || mode !== 'blocs') return;
    const ancien = champ.textContent;
    const bloc = champ.closest('[data-section]');
    bloc.draggable = false;
    champ.contentEditable = 'plaintext-only';
    champ.focus();
    getSelection().selectAllChildren(champ);
    champ.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') champ.textContent = ancien;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        champ.blur();
      }
    });
    champ.addEventListener('blur', () => {
      champ.removeAttribute('contenteditable');
      bloc.draggable = true;
      if (champ.textContent !== ancien) {
        envoyer({ type: 'champ', id: bloc.dataset.section, champ: champ.dataset.champ,
          index: champ.dataset.index, valeur: champ.textContent });
      }
    }, { once: true });
  }, true);

  const effacer = () => {
    for (const n of document.querySelectorAll('.sel-avant, .sel-apres, .sel-gauche, .sel-droite')) {
      n.classList.remove('sel-avant', 'sel-apres', 'sel-gauche', 'sel-droite');
    }
  };
  function visee(event) {
    const n = event.target.closest?.('[data-section]');
    if (!n || n === glisse) return null;
    const r = n.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width;
    const cote = x < 0.2 ? 'gauche' : x > 0.8 ? 'droite' : (event.clientY - r.top) / r.height < 0.5 ? 'avant' : 'apres';
    return { n, cote };
  }

  addEventListener('dragstart', (event) => {
    if (mode === 'detail') return;
    glisse = mode === 'blocs' && event.target.closest?.('[data-section]');
    if (!glisse) {
      if (!event.target.closest?.('[data-entete]')) stop(event);
      return;
    }
    event.stopImmediatePropagation();
    event.dataTransfer.setData('text/plain', glisse.dataset.section);
    event.dataTransfer.effectAllowed = 'move';
  }, true);
  addEventListener('dragover', (event) => {
    if (!glisse) return;
    event.stopImmediatePropagation();
    effacer();
    const but = visee(event);
    if (!but) return;
    event.preventDefault();
    but.n.classList.add(`sel-${but.cote}`);
  }, true);
  addEventListener('drop', (event) => {
    if (!glisse) return;
    stop(event);
    const but = visee(event);
    effacer();
    if (but) envoyer({ type: 'section-deplacer', de: glisse.dataset.section, vers: but.n.dataset.section, cote: but.cote });
  }, true);
  addEventListener('dragend', () => {
    glisse = null;
    effacer();
  });
})();

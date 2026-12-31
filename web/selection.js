// Aperçu uniquement : relie les éléments de la page aux tableaux de réglages du générateur.
(() => {
  // Prévisualisation en plein écran : pas d'outils, les éléments masqués le sont vraiment.
  if (window === parent) {
    document.head.append(Object.assign(document.createElement('style'),
      { textContent: '.masque-apercu { display:none !important; }' }));
    return;
  }
  const INTERFACE = [location.origin];
  const NOMS = { h1: 'Grand titre', h2: 'Titre', h3: 'Sous-titre', p: 'Texte', a: 'Lien', img: 'Image', section: 'Bloc', div: 'Zone',
    form: 'Formulaire', ul: 'Liste', label: 'Libellé', input: 'Champ', button: 'Bouton', aside: 'Encart', nav: 'Navigation',
    details: 'Volet', table: 'Tableau', dl: 'Fiche' };
  let origine;
  let choisi;
  // Éléments choisis ensemble avec Ctrl+clic.
  let groupe = [];
  const style = document.createElement('style');
  style.textContent = '.masque-apercu { opacity:.25 !important; }'
    + '.texte-repere { outline:3px solid #f59e0b !important; outline-offset:3px; box-shadow:0 0 0 8px rgba(245,158,11,.25) !important; }'
    + '.boite { outline:1px dashed #4f46e5; }'
    + '.boite:empty { min-width:90px; min-height:36px; }'
    + '.boite:empty::after { content:"Panneau vide"; margin:auto; font:12px system-ui; color:#4f46e5; }'
    + '.depot-dedans { background:rgba(79,70,229,.15) !important; }'
    + '[draggable=true] { cursor:grab; } [contenteditable] { cursor:text; outline:2px solid #4f46e5; }'
    + '.depot-gauche { box-shadow:inset 5px 0 #4f46e5 !important; } .depot-droite { box-shadow:inset -5px 0 #4f46e5 !important; }'
    + '.depot-dessus { box-shadow:inset 0 5px #4f46e5 !important; } .depot-dessous { box-shadow:inset 0 -5px #4f46e5 !important; }'
    + '.depot-zone { outline:3px dashed #4f46e5 !important; outline-offset:-3px; }'
    + '.outils-apercu { position:absolute; z-index:99999; display:flex; flex-wrap:wrap; align-items:center; gap:4px; max-width:calc(100% - 24px); padding:5px 8px; border-radius:10px; background:#1f2430; color:#fff; box-shadow:0 6px 20px rgba(0,0,0,.35); font:13px/1 system-ui, sans-serif; text-transform:none; letter-spacing:0; }'
    + '.outils-apercu strong { margin-right:4px; font-size:12px; }'
    + '.outils-apercu button { all:unset; cursor:pointer; padding:6px 9px; border-radius:6px; background:#343b4d; color:#fff; }'
    + '.outils-apercu button:hover { background:#4f46e5; }';
  document.head.append(style);

  let page = location.pathname.replace(/^\/(preview\/)?/, '') || 'index.html';
  if (!page.includes('.')) page += '.html';

  const elements = () => [...document.querySelectorAll('[data-bloc], [data-entete]')];
  const trouver = (cle) => elements().find((n) => (n.dataset.bloc || `entete:${n.dataset.entete}`) === cle);
  const repere = (noeud) => noeud.dataset.bloc || `entete:${noeud.dataset.entete}`;

  function surligner(noeud, forme) {
    noeud.style.outline = forme;
    noeud.style.outlineOffset = forme ? '-2px' : '';
  }

  function choisir(noeud) {
    for (const n of [choisi, ...groupe]) if (n) surligner(n, '');
    groupe = [];
    choisi = noeud;
    if (noeud) surligner(noeud, '3px solid #4f46e5');
    montrerOutils();
  }

  function ajouter(noeud) {
    const actuels = groupe.length ? groupe : [choisi].filter(Boolean);
    // Un bloc ne se groupe pas avec ce qu'il contient : le fond d'une section est ignoré.
    if (!actuels.includes(noeud) && actuels.some((n) => noeud.contains(n))) return;
    const suite = actuels.includes(noeud) ? actuels.filter((n) => n !== noeud) : [...actuels, noeud];
    choisir(suite.length === 1 ? suite[0] : null);
    if (suite.length > 1) {
      groupe = suite;
      for (const n of groupe) surligner(n, '3px solid #4f46e5');
      montrerOutils();
    }
    envoyer({ type: 'choix', cle: choisi ? repere(choisi) : '' });
  }

  // Côte à côte : le panneau les range en ligne, sinon en colonne.
  function sens(noeuds) {
    const rects = noeuds.map((n) => n.getBoundingClientRect());
    return rects.every((a) => rects.every((b) => a.top < b.bottom && b.top < a.bottom)) ? 'rangee' : 'colonne';
  }

  // Barre d'outils de l'élément choisi : les réglages courants sans chercher dans le panneau.
  const outils = document.createElement('div');
  outils.className = 'outils-apercu';

  function montrerOutils() {
    outils.remove();
    const cible = [...groupe].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] || choisi;
    if (!cible?.isConnected || !origine) return;
    const bloc = cible.dataset.bloc;
    const bouton = (texte, titre, action) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = texte;
      b.title = titre;
      b.addEventListener('click', action);
      return b;
    };
    const outil = (texte, titre, action) => bouton(texte, titre, () => envoyer({ type: 'outil', cle: repere(choisi), action }));
    const nom = document.createElement('strong');
    if (groupe.length) {
      nom.textContent = `${groupe.length} éléments`;
      outils.replaceChildren(nom,
        bouton('▣ Grouper', 'Réunir dans un panneau',
          () => envoyer({ type: 'grouper', cles: groupe.map(repere), sens: sens(groupe) })),
        bouton('✕', 'Annuler la sélection', deselectionner));
    } else {
      nom.textContent = /(^|[/:])boite-\d+$/.test(repere(choisi)) ? 'Panneau' : bloc ? nomBloc(choisi) : 'En-tête';
      outils.replaceChildren(nom,
        outil('▲', 'Monter', 'monter'), outil('▼', 'Descendre', 'descendre'),
        ...(bloc ? [outil('⇤', 'Aligner à gauche', 'gauche'), outil('↔', 'Centrer', 'centre'), outil('⇥', 'Aligner à droite', 'droite')]
          : [outil('◀', 'Vers la gauche', 'gauche'), outil('▶', 'Vers la droite', 'droite')]),
        ...(/(^|[/:])boite-\d+$/.test(repere(choisi)) ? [outil('⧉ Dissocier', 'Sortir les éléments du panneau', 'dissocier')]
          : choisi.textContent.trim() ? [bouton('✎ Texte', 'Modifier le texte', () => editer(choisi))] : []),
        outil(choisi.classList.contains('masque-apercu') ? 'Afficher' : 'Masquer', 'Afficher ou masquer', 'visible'));
      const englobant = choisi.parentElement.closest('[data-bloc]');
      if (bloc && englobant) outils.append(bouton('⤴', 'Sélectionner la section entière', () => {
        choisir(englobant);
        envoyer({ type: 'choix', cle: repere(englobant) });
      }));
    }
    document.body.append(outils);
    const r = cible.getBoundingClientRect();
    const dessus = r.top + scrollY - outils.offsetHeight - 6;
    outils.style.top = `${dessus > 0 ? dessus : r.bottom + scrollY + 6}px`;
    outils.style.left = `${Math.max(4, Math.min(r.left + scrollX, innerWidth - outils.offsetWidth - 24))}px`;
  }

  function nomBloc(n) {
    if (n.classList.contains('boite')) return 'Panneau';
    if (n.classList.contains('hero')) return 'Bannière d’accueil';
    if (n.classList.contains('story')) return 'Présentation';
    if (n.classList.contains('ad')) return 'Emplacement publicitaire';
    if (n.querySelector(':scope > #featured')) return 'Sélection de produits';
    if (n.id === 'featured') return 'Liste des produits';
    const titre = n.matches('section, form, div') && n.querySelector('h1, h2, h3');
    return titre ? titre.textContent.trim().slice(0, 40) : NOMS[n.tagName.toLowerCase()] || n.tagName.toLowerCase();
  }

  function blocs() {
    return [...document.querySelectorAll('[data-bloc]')].map((n) => {
      const texte = n.textContent.replace(/\s+/g, ' ').trim();
      const masque = n.classList.contains('masque-apercu');
      const classe = (prefixe, valeurs) => valeurs.find((v) => n.classList.contains(`${prefixe}-${v}`)) || '';
      const boite = n.classList.contains('boite');
      return {
        cle: n.dataset.bloc,
        nom: boite ? 'Panneau' : NOMS[n.tagName.toLowerCase()] || n.tagName.toLowerCase(),
        section: nomBloc(n),
        texte: texte.slice(0, 40),
        alignement: classe('al', ['gauche', 'centre', 'droite']),
        largeur: classe('larg', ['contenu', 'parent']),
        hauteur: classe('haut', ['contenu', 'parent']),
        boite: boite ? {
          sens: classe('sens', ['rangee', 'colonne']),
          justifier: classe('j', ['debut', 'centre', 'fin', 'espace']),
          aligner: classe('a', ['centre', 'debut', 'fin', 'etirer']),
        } : null,
        masque,
        ancre: n.dataset.ancre || '',
        liste: Boolean(n.parentElement.closest('ul, ol') === n.parentElement),
        visible: masque || n.getBoundingClientRect().height > 0,
      };
    });
  }

  const envoyer = (message) => origine && parent.postMessage(message, origine);

  const net = (texte) => (texte || '').replace(/\s+/g, ' ').trim();
  function reperer(texte) {
    for (const n of document.querySelectorAll('.texte-repere')) n.classList.remove('texte-repere');
    if (!texte) return;
    const trouves = new Set();
    const parcours = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (parcours.nextNode()) {
      if (net(parcours.currentNode.textContent) === texte) trouves.add(parcours.currentNode.parentElement);
    }
    for (const n of document.body.querySelectorAll('[placeholder], [aria-label], [alt], [title]')) {
      if (['placeholder', 'aria-label', 'alt', 'title'].some((a) => net(n.getAttribute(a)) === texte)) trouves.add(n);
    }
    const visibles = [...trouves].filter((n) => !n.closest('script, style') && n.getClientRects().length);
    for (const n of visibles) n.classList.add('texte-repere');
    visibles[0]?.scrollIntoView({ block: 'center' });
    envoyer({ type: 'repere', trouve: visibles.length > 0 });
  }

  addEventListener('message', ({ origin, data }) => {
    if (!INTERFACE.includes(origin)) return;
    origine = origin;
    if (data.mode !== undefined) return;
    if (data.surligner !== undefined) {
      reperer(data.surligner);
      return;
    }
    const cible = data.cle ? trouver(data.cle) : null;
    choisir(cible);
    if (data.y === undefined) cible?.scrollIntoView({ block: 'nearest' });
    else setTimeout(() => {
      scrollTo({ top: data.y, behavior: 'instant' });
      montrerOutils();
    }, 150);
    for (const noeud of elements()) noeud.draggable = true;
    const decrire = () => envoyer({ type: 'blocs', page: `public/${page}`, blocs: blocs() });
    decrire();
    // Certaines parties (publicité, produits) n'apparaissent qu'après leur chargement.
    setTimeout(decrire, 900);
  });

  addEventListener('scroll', () => envoyer({ type: 'defile', y: scrollY }), { passive: true });

  // Glisser-déposer : l'en-tête avec l'en-tête, un bloc parmi ceux de même niveau.
  let glisse;
  const niveau = (cle) => cle.split('/').slice(0, -1).join('/');
  const effacer = () => {
    for (const n of document.querySelectorAll('[class*="depot-"]')) {
      n.classList.remove('depot-gauche', 'depot-droite', 'depot-dessus', 'depot-dessous', 'depot-zone', 'depot-dedans');
    }
  };

  function visee(event) {
    if (!glisse) return null;
    let noeud = event.target.nodeType === 1 ? event.target : event.target.parentElement;
    const entete = Boolean(glisse.dataset.entete);
    while (noeud && noeud !== document.body) {
      if (!glisse.contains(noeud) && (entete ? noeud.dataset.entete : noeud.dataset.bloc
        && niveau(noeud.dataset.bloc) === niveau(glisse.dataset.bloc))) {
        const r = noeud.getBoundingClientRect();
        const x = (event.clientX - r.left) / r.width;
        const y = (event.clientY - r.top) / r.height;
        const dedans = noeud.classList.contains('boite') && x > 0.12 && x < 0.88 && y > 0.2 && y < 0.8;
        const cote = dedans ? 'dedans'
          : [['gauche', x], ['droite', 1 - x], ['dessus', y], ['dessous', 1 - y]].sort((a, b) => a[1] - b[1])[0][0];
        return { noeud, cote };
      }
      if (entete && noeud.matches('.site-header') && !event.target.closest?.('[data-entete]')) return { noeud, zone: true };
      noeud = noeud.parentElement;
    }
    return null;
  }

  addEventListener('dragstart', (event) => {
    glisse = event.target.nodeType === 1 ? event.target.closest('[data-bloc], [data-entete]') : null;
    if (!glisse) return;
    event.dataTransfer.setData('text/plain', repere(glisse));
    event.dataTransfer.effectAllowed = 'move';
  });
  addEventListener('dragover', (event) => {
    effacer();
    const but = visee(event);
    if (!but) return;
    event.preventDefault();
    but.noeud.classList.add(but.zone ? 'depot-zone' : `depot-${but.cote}`);
  });
  addEventListener('drop', (event) => {
    event.preventDefault();
    const but = visee(event);
    effacer();
    if (!but) return;
    if (but.zone) {
      const tiers = Math.min(2, Math.floor((3 * (event.clientX - but.noeud.getBoundingClientRect().left)) / but.noeud.offsetWidth));
      envoyer({
        type: 'zone', de: glisse.dataset.entete, position: ['gauche', 'centre', 'droite'][tiers],
        comme: event.target.closest('.rang')?.querySelector('[data-entete]')?.dataset.entete || null,
      });
    } else if (glisse.dataset.entete) {
      envoyer({ type: 'entete', de: glisse.dataset.entete, cible: but.noeud.dataset.entete, cote: but.cote });
    } else {
      envoyer({ type: 'bloc', de: glisse.dataset.bloc, vers: but.noeud.dataset.bloc, cote: but.cote });
    }
  });
  addEventListener('dragend', () => {
    glisse = null;
    effacer();
  });

  // Modification du texte sur place, par double-clic ou avec la barre d'outils.
  addEventListener('dblclick', (event) => {
    const point = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    let texte = point?.startContainer;
    if (texte?.nodeType !== 3) texte = [...event.target.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (!texte?.textContent.trim()
      || event.target.closest('[contenteditable], input, textarea, select, .outils-apercu')) return;
    event.preventDefault();
    editer(event.target, texte);
  }, true);

  function premierTexte(noeud) {
    const parcours = document.createTreeWalker(noeud, NodeFilter.SHOW_TEXT);
    while (parcours.nextNode()) if (parcours.currentNode.textContent.trim()) return parcours.currentNode;
    return null;
  }

  function editer(cible, texte = premierTexte(cible)) {
    if (!texte) return;
    const ancien = texte.textContent;
    const champ = document.createElement('span');
    champ.contentEditable = 'plaintext-only';
    champ.textContent = ancien;
    texte.replaceWith(champ);
    for (const noeud of elements()) noeud.draggable = false;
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
      const nouveau = champ.textContent;
      champ.replaceWith(nouveau);
      for (const noeud of elements()) noeud.draggable = true;
      if (nouveau !== ancien) envoyer({ type: 'texte', ancien, nouveau });
    }, { once: true });
  }

  addEventListener('keydown', (event) => {
    if (!event.ctrlKey || event.target.closest('[contenteditable], input, textarea')) return;
    const pas = { z: event.shiftKey ? 1 : -1, y: 1 }[event.key.toLowerCase()];
    if (!pas) return;
    event.preventDefault();
    envoyer({ type: 'historique', pas });
  });

  addEventListener('mouseover', ({ target }) => {
    const noeud = target.closest('[data-bloc], [data-entete]');
    if (noeud && noeud !== choisi && !groupe.includes(noeud)) surligner(noeud, '2px dashed #4f46e5');
  });
  addEventListener('mouseout', ({ target }) => {
    const noeud = target.closest('[data-bloc], [data-entete]');
    if (noeud && noeud !== choisi && !groupe.includes(noeud)) surligner(noeud, '');
  });
  // Un clic sélectionne sans suivre le lien ; le bouton du menu garde son effet.
  function deselectionner() {
    choisir(null);
    envoyer({ type: 'choix', cle: '' });
  }

  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (choisi || groupe.length) && !event.target.closest('[contenteditable]')) deselectionner();
  });

  addEventListener('click', (event) => {
    if (event.target.closest('.outils-apercu') || !origine || event.target.closest('[contenteditable]')) return;
    const noeud = event.target.closest('[data-bloc], [data-entete]');
    const multiple = event.ctrlKey || event.metaKey;
    const selection = choisi || groupe.length;
    // Le fond d'un bloc qui en contient d'autres compte comme un espace vide tant qu'une sélection existe.
    const fond = !multiple && selection && noeud === event.target && noeud.firstElementChild;
    if (!noeud || fond) {
      if (selection && !multiple) deselectionner();
      if (!noeud) return;
    }
    if (!event.target.closest('.menu-btn')) {
      event.preventDefault();
      event.stopPropagation();
    }
    if (fond) return;
    if (multiple) {
      ajouter(noeud);
      return;
    }
    choisir(noeud);
    envoyer({ type: 'choix', cle: repere(noeud) });
  }, true);
  addEventListener('submit', (event) => event.preventDefault(), true);
})();

// Onglets « Blocs » et « Animations », inspecteur de droite et listes du catalogue.
const $ = (id) => document.getElementById(id);
const el = (balise, props = {}, ...enfants) => {
  const noeud = Object.assign(document.createElement(balise), props);
  noeud.append(...enfants.filter(Boolean));
  return noeud;
};
const bouton = (texte, action, titre = '', props = {}) => el('button', { type: 'button', textContent: texte, title: titre, onclick: action, ...props });
const identifiant = () => Math.random().toString(36).slice(2, 9);

const ANIMATIONS = {
  aucune: ['🚫', 'Aucune (fige le thème)'], fondu: ['🌫', 'Fondu'], monter: ['⬆', 'Monter'], descendre: ['⬇', 'Descendre'],
  gauche: ['➡', 'Depuis la gauche'], droite: ['⬅', 'Depuis la droite'], 'zoom-avant': ['🔍', 'Zoom avant'],
  'zoom-arriere': ['🔎', 'Zoom arrière'], rotation: ['🔄', 'Rotation'], bascule: ['📐', 'Bascule'],
  retournement: ['🃏', 'Retournement'], flou: ['💧', 'Flou → net'], rebond: ['🏀', 'Rebond'], pulsation: ['💓', 'Pulsation'],
  flottement: ['🎈', 'Flottement'], balancement: ['🔔', 'Balancement'], secousse: ['📳', 'Secousse'],
  brillance: ['✨', 'Brillance'], 'arc-en-ciel': ['🌈', 'Arc-en-ciel'], ombre: ['🕶', 'Ombre portée'],
};
const DECLENCHEURS = { apparition: 'À l’arrivée à l’écran', chargement: 'Au chargement', survol: 'Au survol', clic: 'Au clic' };
const COURBES = { ease: 'Naturelle', linear: 'Constante', 'ease-in': 'Accélère', 'ease-out': 'Ralentit', 'ease-in-out': 'Douce', rebond: 'Élastique' };
const MODES = { blocs: 'blocs', animations: 'animer', styles: 'animer' };
const TEINTES = { couleur: 'Texte', fond: 'Fond', couleur_bordure: 'Bordure' };
const MESURES = {
  taille: ['Taille du texte', 8, 96, 'px'], interieur: ['Espace intérieur', 0, 100, 'px'], marge: ['Espace extérieur', 0, 100, 'px'],
  largeur: ['Largeur', 5, 100, '%'], arrondi: ['Arrondi des coins', 0, 100, 'px'], bordure: ['Épaisseur de bordure', 0, 12, 'px'],
  opacite: ['Opacité', 0, 100, '%'],
};
const LISTES = {
  police: ['Police', { titres: 'Titres', serif: 'Serif', sans: 'Sans', mono: 'Chasse fixe' }],
  graisse: ['Graisse', { fin: 'Fin', normal: 'Normal', gras: 'Gras' }],
  casse: ['Casse', { normale: 'Normale', majuscules: 'MAJUSCULES' }],
  alignement: ['Alignement', { gauche: 'Gauche', centre: 'Centre', droite: 'Droite' }],
  ombre: ['Ombre', { aucune: 'Aucune', legere: 'Légère', forte: 'Forte' }],
  visibilite: ['Masquer', { masque: 'Partout', mobile: 'Sur mobile', ordinateur: 'Sur ordinateur' }],
};
const RESERVEES = ['index', 'catalogue', 'produit', 'panier', 'commander', 'commande', 'login', 'register', 'verify', 'reset',
  'forgot', 'email', 'profile', 'maison', 'contact', 'cgv', 'conditions', 'confidentialite', 'confidentialite-vitrine',
  'mentions-legales', 'api'];
const slug = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');

export function creerEditeur({ form, planifier, envoyer, pageAffichee, rafraichir, categoriesChangees, pagesChangees }) {
  let schema = { types: {}, style: [] };
  let pages = {};
  let effets = {};
  let styles = {};
  let ajoutees = [];
  let plans = {};
  const fichiers = {};
  let section = '';
  let element = null; // { nom, options, portee, commun }
  let ongletActif = '';

  const courants = () => pages[pageAffichee()] ?? plans[pageAffichee()] ?? [];
  const bloc = () => courants().find((b) => b.id === section);
  const mode = () => MODES[ongletActif] || 'detail';

  function informer(voir = false) {
    const options = element?.options;
    envoyer({ mode: mode(), section, cible: options ? options[element.portee].cible : '', voir });
  }

  /* ---------- Blocs ---------- */

  function modifier(action, garder = false) {
    const liste = structuredClone(courants());
    action(liste);
    pages[pageAffichee()] = liste;
    planifier();
    afficherListe();
    if (!garder) afficherInspecteur();
  }

  function choisirBloc(id, voir = false) {
    section = id;
    afficherListe();
    afficherInspecteur();
    informer(voir);
  }

  function ajouterBloc(type, apres) {
    const nouveau = { id: identifiant(), type };
    for (const c of [...schema.types[type].champs, ...schema.style]) nouveau[c.cle] = structuredClone(c.defaut);
    section = nouveau.id;
    modifier((liste) => {
      const rang = liste.findIndex((b) => b.id === apres);
      liste.splice(rang < 0 ? liste.length : rang + 1, 0, nouveau);
    });
  }

  function agir(id, action) {
    if (action === 'ajouter') return catalogue(id);
    const rang = courants().findIndex((b) => b.id === id);
    if (rang < 0) return;
    modifier((liste) => {
      if (action === 'monter' || action === 'descendre') {
        const autre = rang + (action === 'monter' ? -1 : 1);
        if (liste[autre]) [liste[rang], liste[autre]] = [liste[autre], liste[rang]];
      } else if (action === 'dupliquer' && liste[rang].type !== 'origine') {
        const copie = { ...structuredClone(liste[rang]), id: identifiant() };
        liste.splice(rang + 1, 0, copie);
        section = copie.id;
      } else if (action === 'masquer' || (action === 'supprimer' && liste[rang].type === 'origine')) {
        liste[rang].masque = !liste[rang].masque;
      } else if (action === 'supprimer') {
        liste.splice(rang, 1);
        section = '';
      }
    });
  }

  function deplacer(de, vers, cote) {
    modifier((liste) => {
      const [porte] = liste.splice(liste.findIndex((b) => b.id === de), 1);
      const rang = liste.findIndex((b) => b.id === vers);
      if (!porte || rang < 0) return;
      // Posé sur un côté : les deux blocs partagent la ligne.
      if (cote === 'gauche' || cote === 'droite') {
        for (const b of [porte, liste[rang]]) if (b.largeur === 'pleine' || b.largeur === 'etroite') b.largeur = 'moitie';
      }
      liste.splice(rang + (cote === 'apres' || cote === 'droite' ? 1 : 0), 0, porte);
    });
  }

  function catalogue(apres) {
    const fond = el('div', { className: 'voile' });
    const fermer = () => fond.remove();
    fond.append(el('div', { className: 'boite-ajout' },
      el('div', { className: 'titre-ajout' }, el('strong', { textContent: 'Ajouter un bloc' }), bouton('✕', fermer, 'Fermer')),
      el('div', { className: 'catalogue-blocs' }, ...Object.entries(schema.types).filter(([t]) => t !== 'origine')
        .map(([type, t]) => el('button', { type: 'button', onclick: () => { fermer(); ajouterBloc(type, apres); } },
          el('span', { textContent: t.icone }), el('strong', { textContent: t.nom }), el('small', { textContent: t.aide }))))));
    fond.addEventListener('click', (e) => { if (e.target === fond) fermer(); });
    document.body.append(fond);
  }

  const libelle = (b) => (b.type === 'origine' ? b.nom || 'Élément de la page' : schema.types[b.type].nom);

  function afficherListe() {
    const disponible = Boolean(plans[pageAffichee()]);
    $('blocs_page').replaceChildren(...courants().map((b) => {
      const ligne = el('div', { className: `bloc-ligne${b.id === section ? ' choisi' : ''}${b.masque ? ' masque' : ''}`, draggable: true },
        el('span', { className: 'icone', textContent: schema.types[b.type].icone }),
        el('span', { className: 'titre' }, el('strong', { textContent: libelle(b) }),
          el('small', { textContent: b.titre || b.bouton || '' })),
        bouton('👁', (e) => { e.stopPropagation(); agir(b.id, 'masquer'); }, 'Masquer ou afficher'),
        b.type !== 'origine' && bouton('🗑', (e) => { e.stopPropagation(); agir(b.id, 'supprimer'); }, 'Supprimer'));
      ligne.addEventListener('click', () => choisirBloc(b.id, true));
      ligne.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-bloc', b.id));
      ligne.addEventListener('dragover', (e) => e.preventDefault());
      ligne.addEventListener('drop', (e) => {
        e.preventDefault();
        const de = e.dataTransfer.getData('text/x-bloc');
        const r = ligne.getBoundingClientRect();
        if (de && de !== b.id) deplacer(de, b.id, e.clientY < r.top + r.height / 2 ? 'avant' : 'apres');
      });
      return ligne;
    }));
    $('ajouter_bloc').disabled = !disponible;
    $('page_origine').hidden = !pages[pageAffichee()];
  }

  /* ---------- Champs de l'inspecteur ---------- */

  const groupe = (titre, ...contenu) => el('div', { className: 'champ' }, el('span', { className: 'nom', textContent: titre }), ...contenu);

  function segments(valeurs, valeur, action) {
    const zone = el('div', { className: 'segments' });
    zone.append(...Object.entries(valeurs).map(([v, t]) => bouton(t, () => {
      for (const b of zone.children) b.setAttribute('aria-pressed', String(b.textContent === t));
      action(v);
    }, '', { ariaPressed: String(v === valeur) })));
    return zone;
  }

  function liste(valeurs, valeur, action) {
    const s = el('select', {}, ...Object.entries(valeurs).map(([v, t]) => el('option', { value: v, textContent: t })));
    s.value = valeur;
    s.addEventListener('input', () => action(s.value));
    return s;
  }

  function curseur(valeur, min, max, pas, unite, action) {
    const sortie = el('output', { textContent: `${valeur} ${unite}` });
    const c = el('input', { type: 'range', min, max, step: pas, value: valeur });
    c.addEventListener('input', () => {
      sortie.textContent = `${c.value} ${unite}`;
      action(Number(c.value));
    });
    return el('div', { className: 'curseur' }, c, sortie);
  }

  function envoiImage(action, multiple = false) {
    const c = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple });
    c.addEventListener('change', async (e) => {
      e.stopPropagation();
      const noms = [];
      for (const f of c.files) {
        const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[f.type];
        if (!ext || f.size > 2_000_000) continue;
        const nom = `bloc-${identifiant()}.${ext}`;
        fichiers[nom] = await new Promise((resoudre) => {
          const lecteur = new FileReader();
          lecteur.onload = () => resoudre(lecteur.result);
          lecteur.readAsDataURL(f);
        });
        noms.push(nom);
      }
      if (noms.length) action(noms);
      else alert('Image JPEG, PNG ou WebP de 2 Mo au plus.');
    });
    return c;
  }

  function widget(c, b) {
    // La saisie ne reconstruit pas l'inspecteur : le curseur reste dans le champ.
    const poser = (v, garder = true) => modifier((l) => { l.find((x) => x.id === b.id)[c.cle] = v; }, garder);
    const actuel = () => bloc()[c.cle];
    if (c.type === 'choix') {
      return Object.keys(c.choix).length > 5 ? liste(c.choix, b[c.cle], poser) : segments(c.choix, b[c.cle], poser);
    }
    if (c.type === 'nombre') {
      const champ = el('input', { type: 'number', min: c.min, max: c.max, value: b[c.cle] });
      const regler = (v) => {
        const n = Math.min(c.max, Math.max(c.min, Math.round(v) || c.min));
        champ.value = n;
        poser(n);
      };
      champ.addEventListener('change', () => regler(champ.value));
      return el('div', { className: 'compteur' }, bouton('−', () => regler(actuel() - 1)), champ, bouton('+', () => regler(actuel() + 1)));
    }
    if (c.type === 'categorie') {
      const categories = categoriesDe('categories');
      const nouvelle = el('input', { placeholder: 'Nouvelle catégorie' });
      return el('div', {},
        liste({ '': 'Toutes', ...categories }, b[c.cle], (v) => poser(v)),
        el('div', { className: 'ligne' }, nouvelle, bouton('+ Créer', () => {
          if (!nouvelle.value.trim()) return;
          poser(ajouterEntree('categories', nouvelle.value.trim()), false);
        })));
    }
    if (c.type === 'image') {
      return el('div', {}, envoiImage(([nom]) => poser(nom, false)),
        b[c.cle] && bouton('Retirer l’image', () => poser('', false)));
    }
    if (c.type === 'images') {
      return el('div', {}, ...b[c.cle].map((nom, i) => el('div', { className: 'ligne' },
        el('span', { textContent: `Image ${i + 1}` }), bouton('🗑', () => poser(actuel().filter((_, j) => j !== i), false)))),
      envoiImage((noms) => poser([...actuel(), ...noms], false), true));
    }
    if (c.type === 'liste') {
      const changer = (i, cle, v) => poser(actuel().map((x, j) => (j === i ? { ...x, [cle]: v } : x)));
      return el('div', {}, ...b[c.cle].map((x, i) => {
        const titre = el('input', { value: x.titre });
        const texte = el('textarea', { rows: 2, value: x.texte });
        titre.addEventListener('input', () => changer(i, 'titre', titre.value));
        texte.addEventListener('input', () => changer(i, 'texte', texte.value));
        return el('div', { className: 'entree' }, el('div', { className: 'ligne' }, titre,
          bouton('▲', () => {
            if (!i) return;
            const l = [...actuel()];
            [l[i - 1], l[i]] = [l[i], l[i - 1]];
            poser(l, false);
          }), bouton('🗑', () => poser(actuel().filter((_, j) => j !== i), false))), texte);
      }), bouton('+ Ajouter', () => poser([...actuel(), { titre: 'Titre', texte: 'Texte' }], false)));
    }
    const champ = c.type === 'long' ? el('textarea', { rows: 4, value: b[c.cle] }) : el('input', { value: b[c.cle] });
    if (c.type === 'lien') champ.setAttribute('list', 'liens_connus');
    champ.addEventListener('input', () => {
      if (c.type !== 'lien' || /^($|\/(?!\/)|https:\/\/\S+$|mailto:\S+@\S+)/.test(champ.value)) poser(champ.value);
    });
    return champ;
  }

  function fiche(b) {
    const t = schema.types[b.type];
    return [
      el('h3', { textContent: `${t.icone} ${libelle(b)}` }),
      el('div', { className: 'actions' }, bouton('▲', () => agir(b.id, 'monter'), 'Monter'), bouton('▼', () => agir(b.id, 'descendre'), 'Descendre'),
        b.type !== 'origine' && bouton('⧉ Dupliquer', () => agir(b.id, 'dupliquer')),
        bouton(b.masque ? 'Afficher' : 'Masquer', () => agir(b.id, 'masquer')),
        b.type !== 'origine' && bouton('🗑', () => agir(b.id, 'supprimer'), 'Supprimer')),
      b.type === 'origine' && el('p', { className: 'aide', textContent: 'Élément propre à la page : ses textes se modifient dans « Détails » ou « Textes ».' }),
      ...t.champs.map((c) => groupe(c.nom, widget(c, b))),
      el('h4', { textContent: 'Disposition' }),
      ...schema.style.map((c) => groupe(c.nom, widget(c, b))),
    ];
  }

  /* ---------- Élément choisi (style et animations) ---------- */

  const page = () => (element?.commun ? '*' : pageAffichee());
  const cible = () => element.options[element.portee].cible;
  const effetActuel = () => (effets[page()] || []).find((e) => e.cible === cible());
  const styleActuel = () => (styles[page()] || []).find((s) => s.cible === cible());
  const nomElement = () => `${element.nom} — ${element.options[element.portee].nom.toLowerCase()}`;

  const enTeteElement = () => [
    el('h3', { textContent: element.nom }),
    groupe('Appliquer à', ...element.options.map((o, i) => bouton(`${o.nom} (${o.nombre})`, () => {
      element.portee = i;
      afficherInspecteur();
      informer();
    }, '', { className: 'portee', ariaPressed: String(i === element.portee) }))),
    bouton('⤴ Sélectionner l’élément qui le contient', () => envoyer({ mode: 'animer', remonter: true, cible: cible() })),
  ];

  // Rouvre un réglage de la liste, même si l'élément n'est pas cliquable.
  function reprendre(cle, reglage, nombre = 1) {
    element = { nom: reglage.nom?.split(' — ')[0] || reglage.cible, commun: cle === '*', portee: 0,
      options: [{ nom: 'Cible actuelle', cible: reglage.cible, nombre }] };
    afficherInspecteur();
    informer();
  }

  /* ---------- Style ---------- */

  function poserStyle(changements, redessiner = false) {
    const liste_ = (styles[page()] ??= []);
    let s = styleActuel();
    if (!s) {
      s = { cible: cible() };
      liste_.push(s);
    }
    for (const [k, v] of Object.entries(changements)) {
      if (v === undefined) delete s[k];
      else s[k] = v;
    }
    s.nom = nomElement();
    if (!Object.keys(s).some((k) => k !== 'cible' && k !== 'nom')) {
      retirerStyle(page(), s.cible);
      return;
    }
    planifier();
    afficherStyles();
    if (redessiner) afficherInspecteur();
  }

  function retirerStyle(cle, selecteur) {
    styles[cle] = styles[cle].filter((s) => s.cible !== selecteur);
    if (!styles[cle].length) delete styles[cle];
    planifier();
    afficherStyles();
    afficherInspecteur();
  }

  const effacer = (cle) => bouton('↺', () => poserStyle({ [cle]: undefined }, true), 'Valeur du thème', { className: 'effacer' });

  function ficheStyle() {
    if (!element) {
      return [el('h3', { textContent: '🎨 Style' }),
        el('p', { className: 'aide', textContent: 'Cliquez n’importe quel élément de l’aperçu : titre, image, article, bouton, lien du menu…' })];
    }
    const s = styleActuel() || {};
    return [
      ...enTeteElement(),
      el('h4', { textContent: 'Couleurs' }),
      ...Object.entries(TEINTES).map(([cle, nom]) => {
        const c = el('input', { type: 'color', value: s[cle] || '#000000', className: s[cle] ? '' : 'inutilise' });
        c.addEventListener('input', () => {
          c.className = '';
          poserStyle({ [cle]: c.value });
        });
        return groupe(nom, el('div', { className: 'ligne' }, c, effacer(cle)));
      }),
      el('h4', { textContent: 'Dimensions' }),
      ...Object.entries(MESURES).map(([cle, [nom, min, max, unite]]) => {
        const sortie = el('output', { textContent: s[cle] === undefined ? 'thème' : `${s[cle]} ${unite}` });
        const c = el('input', { type: 'range', min, max, value: s[cle] ?? min });
        c.addEventListener('input', () => {
          sortie.textContent = `${c.value} ${unite}`;
          poserStyle({ [cle]: Number(c.value) });
        });
        return groupe(nom, el('div', { className: 'curseur' }, c, sortie, effacer(cle)));
      }),
      el('h4', { textContent: 'Présentation' }),
      ...Object.entries(LISTES).map(([cle, [nom, valeurs]]) => groupe(nom,
        liste({ '': cle === 'visibilite' ? 'Non' : 'Comme le thème', ...valeurs }, s[cle] || '',
          (v) => poserStyle({ [cle]: v || undefined })))),
      styleActuel() && bouton('Tout remettre comme le thème', () => retirerStyle(page(), cible())),
    ];
  }

  function afficherStyles() {
    const lignes = ['*', pageAffichee()].flatMap((cle) => (styles[cle] || []).map((s) => el('div', { className: 'bloc-ligne' },
      el('span', { className: 'icone', textContent: '🎨' }),
      el('span', { className: 'titre' }, el('strong', { textContent: s.nom || s.cible }),
        el('small', { textContent: cle === '*' ? 'Toutes les pages' : 'Cette page' })),
      bouton('✎', () => reprendre(cle, s), 'Modifier'),
      bouton('🗑', () => retirerStyle(cle, s.cible), 'Retirer'))));
    $('liste_styles').replaceChildren(...(lignes.length ? lignes : [el('p', { className: 'aide', textContent: 'Aucun réglage sur cette page.' })]));
  }

  /* ---------- Pages ajoutées ---------- */

  const chemin = (p) => `public/${p.slug}.html`;
  const perso = () => ajoutees.find((p) => chemin(p) === pageAffichee());

  function afficherPages() {
    const actuelle = perso();
    const nouvelle = el('input', { placeholder: 'Titre de la nouvelle page', maxLength: 60 });
    const creer = () => {
      const titre = nouvelle.value.replace(/[^\p{L}\p{N} ’'.&-]/gu, '').trim();
      const base = slug(titre);
      if (!base || ajoutees.length >= 20) return;
      let adresse = base;
      for (let i = 2; RESERVEES.includes(adresse) || ajoutees.some((p) => p.slug === adresse); i += 1) adresse = `${base}-${i}`;
      ajoutees.push({ slug: adresse, titre, menu: true });
      pagesChangees(`${adresse}.html`);
      planifier();
    };
    nouvelle.addEventListener('keydown', (e) => { if (e.key === 'Enter') creer(); });
    nouvelle.addEventListener('input', (e) => e.stopPropagation());
    let reglages = null;
    if (actuelle) {
      const titre = el('input', { value: actuelle.titre, maxLength: 60 });
      titre.addEventListener('input', (e) => {
        e.stopPropagation();
        const valeur = titre.value.replace(/[^\p{L}\p{N} ’'.&-]/gu, '').trim();
        if (!valeur) return;
        actuelle.titre = valeur;
        pagesChangees();
        planifier();
      });
      const menu = el('input', { type: 'checkbox', checked: actuelle.menu });
      menu.addEventListener('input', (e) => {
        e.stopPropagation();
        actuelle.menu = menu.checked;
        planifier();
      });
      reglages = el('div', { className: 'entree' },
        groupe(`Titre de la page /${actuelle.slug}.html`, titre),
        el('label', { className: 'ligne' }, menu, el('span', { textContent: 'Lien dans le menu' })),
        bouton('🗑 Supprimer cette page', () => {
          if (!confirm(`Supprimer la page « ${actuelle.titre} » ?`)) return;
          for (const liste_ of [pages, effets, styles]) delete liste_[chemin(actuelle)];
          ajoutees = ajoutees.filter((p) => p !== actuelle);
          pagesChangees('');
          planifier();
        }));
    }
    $('pages_perso').replaceChildren(...[reglages,
      el('div', { className: 'ligne' }, nouvelle, bouton('＋ Nouvelle page', creer))].filter(Boolean));
  }

  /* ---------- Animations ---------- */

  function poserEffet(changements, redessiner = false) {
    const liste_ = (effets[page()] ??= []);
    let e = effetActuel();
    if (!e) {
      e = { cible: cible(), type: 'monter', declencheur: 'apparition', courbe: 'ease', duree: 0.8, delai: 0,
        decalage: element.options[element.portee].nombre > 1 ? 0.1 : 0, repetition: 1 };
      liste_.push(e);
    }
    Object.assign(e, changements);
    e.nom = nomElement();
    planifier();
    afficherEffets();
    if (redessiner) afficherInspecteur();
  }

  function retirerEffet(cle, selecteur) {
    effets[cle] = effets[cle].filter((e) => e.cible !== selecteur);
    if (!effets[cle].length) delete effets[cle];
    planifier();
    afficherEffets();
    afficherInspecteur();
  }

  function ficheEffet() {
    if (!element) {
      return [el('h3', { textContent: '✨ Animations' }),
        el('p', { className: 'aide', textContent: 'Cliquez n’importe quel élément de l’aperçu : titre, image, article, bouton, lien du menu…' })];
    }
    const e = effetActuel();
    const nombre = element.options[element.portee].nombre;
    const boucle = e && e.repetition === 0;
    return [
      ...enTeteElement(),
      groupe('Animation', el('div', { className: 'effets' }, ...Object.entries(ANIMATIONS).map(([type, [icone, nom]]) => bouton(`${icone} ${nom}`,
        () => poserEffet({ type }, true), '', { ariaPressed: String(e?.type === type) })))),
      ...(e && e.type !== 'aucune' ? [
        groupe('Déclenchement', segments(DECLENCHEURS, e.declencheur, (declencheur) => poserEffet({ declencheur }))),
        groupe('Durée', curseur(e.duree, 0.1, 10, 0.1, 's', (duree) => poserEffet({ duree }))),
        groupe('Attente avant de démarrer', curseur(e.delai, 0, 10, 0.1, 's', (delai) => poserEffet({ delai }))),
        nombre > 1 && groupe('Décalage entre les éléments (cascade)', curseur(e.decalage, 0, 2, 0.05, 's', (decalage) => poserEffet({ decalage }))),
        groupe('Répétitions', segments({ 0: 'En boucle', 1: '1', 2: '2', 3: '3', 5: '5' }, String(e.repetition), (n) => poserEffet({ repetition: Number(n) }))),
        boucle && el('p', { className: 'aide', textContent: 'En boucle : l’animation ne s’arrête pas.' }),
        groupe('Rythme', liste(COURBES, e.courbe, (courbe) => poserEffet({ courbe }))),
        bouton('▶ Rejouer', rafraichir),
      ] : []),
      e && bouton('Retirer l’animation', () => retirerEffet(page(), cible())),
    ];
  }

  function afficherEffets() {
    const lignes = ['*', pageAffichee()].flatMap((cle) => (effets[cle] || []).map((e) => el('div', { className: 'bloc-ligne' },
      el('span', { className: 'icone', textContent: ANIMATIONS[e.type][0] }),
      el('span', { className: 'titre' }, el('strong', { textContent: ANIMATIONS[e.type][1] }),
        el('small', { textContent: `${cle === '*' ? 'Toutes les pages · ' : ''}${e.nom || e.cible}` })),
      bouton('✎', () => reprendre(cle, e, e.decalage ? 2 : 1), 'Modifier'),
      bouton('🗑', () => retirerEffet(cle, e.cible), 'Retirer'))));
    $('liste_effets').replaceChildren(...(lignes.length ? lignes : [el('p', { className: 'aide', textContent: 'Aucune animation sur cette page.' })]));
  }

  function afficherInspecteur() {
    const inspecteur = $('inspecteur');
    const haut = inspecteur.scrollTop;
    inspecteur.hidden = mode() === 'detail';
    let contenu = [];
    if (mode() === 'animer') contenu = ongletActif === 'styles' ? ficheStyle() : ficheEffet();
    else if (mode() === 'blocs') {
      contenu = bloc() ? fiche(bloc()) : [el('h3', { textContent: 'Aucun bloc sélectionné' }),
        el('p', { className: 'aide', textContent: 'Cliquez un bloc dans l’aperçu ou dans la liste. Double-cliquez un texte pour l’écrire directement.' })];
    }
    inspecteur.replaceChildren(...contenu.filter(Boolean));
    inspecteur.scrollTop = haut;
  }

  /* ---------- Listes du catalogue (catégories, finitions) ---------- */

  const categoriesDe = (champ) => Object.fromEntries(form.elements[champ].value.split('\n').filter((l) => l.trim()).map((l) => {
    const [cle, ...reste] = l.split('=');
    return [cle.trim(), reste.join('=').trim()];
  }));

  function ecrire(champ, objet) {
    form.elements[champ].value = Object.entries(objet).map(([k, v]) => `${k} = ${v}`).join('\n');
    categoriesChangees();
    planifier();
  }

  function ajouterEntree(champ, nom) {
    const actuelles = categoriesDe(champ);
    const base = nom.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '') || 'autre';
    let cle = base;
    for (let i = 0; cle in actuelles; i += 1) cle = `${base}-${'bcdefghijklmnopqrstuvwxyz'[i % 25].repeat(Math.floor(i / 25) + 1)}`;
    ecrire(champ, { ...actuelles, [cle]: nom });
    listes();
    return cle;
  }

  function listes() {
    for (const zone of document.querySelectorAll('[data-liste]')) {
      const champ = zone.dataset.liste;
      const nouvelle = el('input', { placeholder: zone.dataset.nouveau });
      const creer = () => nouvelle.value.trim() && ajouterEntree(champ, nouvelle.value.trim());
      nouvelle.addEventListener('keydown', (e) => { if (e.key === 'Enter') creer(); });
      zone.replaceChildren(...Object.entries(categoriesDe(champ)).map(([cle, nom]) => {
        const saisie = el('input', { value: nom });
        saisie.addEventListener('input', () => {
          if (saisie.value.trim()) ecrire(champ, { ...categoriesDe(champ), [cle]: saisie.value });
        });
        return el('div', { className: 'ligne' }, saisie, bouton('🗑', () => {
          const reste = categoriesDe(champ);
          delete reste[cle];
          if (!Object.keys(reste).length) return;
          ecrire(champ, reste);
          listes();
        }, 'Supprimer'));
      }), el('div', { className: 'ligne' }, nouvelle, bouton('+ Ajouter', creer)));
    }
  }

  /* ---------- Raccordement ---------- */

  function afficher() {
    afficherListe();
    afficherEffets();
    afficherStyles();
    // Ne pas reconstruire un champ en cours de saisie.
    if (!$('pages_perso').contains(document.activeElement)) afficherPages();
    if (!$('inspecteur').contains(document.activeElement)) afficherInspecteur();
  }

  $('ajouter_bloc').addEventListener('click', () => catalogue(section));
  $('page_origine').addEventListener('click', () => {
    delete pages[pageAffichee()];
    section = '';
    planifier();
    afficherListe();
    afficherInspecteur();
  });
  // Les champs de l'inspecteur gèrent eux-mêmes leur valeur.
  $('inspecteur').addEventListener('input', (e) => e.stopPropagation());

  return {
    charger(site, recu) {
      schema = recu;
      pages = structuredClone(site.pages || {});
      effets = structuredClone(site.effets || {});
      styles = structuredClone(site.styles || {});
      ajoutees = structuredClone(site.pages_ajoutees || []);
      plans = {};
      section = '';
      element = null;
      listes();
      pagesChangees();
    },
    etat: () => ({ pages, effets, styles, ajoutees }),
    restaurer(ancien) {
      ({ pages, effets, styles, ajoutees } = structuredClone(ancien));
      pagesChangees();
      listes();
      afficher();
      afficherInspecteur();
    },
    donnees: () => ({ pages, effets, styles, pages_ajoutees: ajoutees }),
    pagesAjoutees: () => ajoutees,
    ajouterImages: (recues) => Object.assign(fichiers, recues),
    images() {
      const utilisees = JSON.stringify(pages);
      return Object.fromEntries(Object.entries(fichiers).filter(([nom]) => utilisees.includes(nom)));
    },
    plans(recus) {
      plans = recus;
      if (section && !bloc()) section = '';
      afficher();
    },
    onglet(nom) {
      ongletActif = nom;
      afficherInspecteur();
      informer();
    },
    pageChangee() {
      section = '';
      element = null;
      afficher();
      afficherInspecteur();
    },
    cadreCharge: () => informer(),
    estActif: () => mode() !== 'detail',
    recevoir(data) {
      if (data.type === 'section') choisirBloc(data.id);
      else if (data.type === 'section-action') agir(data.id, data.action);
      else if (data.type === 'section-deplacer') deplacer(data.de, data.vers, data.cote);
      else if (data.type === 'champ') {
        section = data.id;
        const [cle, sous] = data.champ.split('.');
        const valeur = data.valeur.trim();
        modifier((l) => {
          const b = l.find((x) => x.id === data.id);
          if (sous) b[cle][data.index][sous] = valeur;
          else b[cle] = valeur;
        });
      } else if (data.type === 'cible') {
        element = data.options.length ? { nom: data.nom, options: data.options, commun: data.commun, portee: 0 } : null;
        if (element) {
          const poses = (ongletActif === 'styles' ? styles : effets)[page()] || [];
          const deja = element.options.findIndex((o) => poses.some((e) => e.cible === o.cible));
          if (deja > 0) element.portee = deja;
        }
        $('inspecteur').scrollTop = 0;
        afficherInspecteur();
        informer();
      } else return false;
      return true;
    },
  };
}

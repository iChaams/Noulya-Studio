// Accueil par le choix du thème, progression entre les rubriques et liste de ce qui reste à compléter.

const $ = (id) => document.getElementById(id);
const el = (balise, props = {}, ...enfants) => {
  const noeud = Object.assign(document.createElement(balise), props);
  noeud.append(...enfants);
  return noeud;
};

const DOMAINE = '(?!www\\.)([a-z0-9]([a-z0-9\\-]*[a-z0-9])?\\.)+[a-z]{2,}';

const simplifier = (texte, garder) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(garder, '-').replace(/^-+|-+$/g, '');

// Valeurs d'exemple du modèle de base : [rubrique, champ, reste à remplacer ?, libellé].
const A_COMPLETER = [
  ['identite', 'domaine', (v) => v.endsWith('.example'), 'Votre nom de domaine'],
  ['identite', 'editeur', (v) => v === 'Éditeur Exemple', 'Le nom de l’éditeur (mentions légales)'],
  ['identite', 'ville', (v) => v.startsWith('00000'), 'La ville de l’éditeur'],
  ['identite', 'legal_adresse', (v) => !v, 'Votre adresse (pages légales et factures)'],
  ['identite', 'legal_siret', (v) => !v, 'Votre SIRET (pages légales et factures)'],
  ['identite', 'legal_delai', (v) => !v, 'Le délai de préparation (conditions de vente)'],
  ['identite', 'legal_mediateur', (v) => !v, 'Le médiateur de la consommation (obligatoire)'],
  ['serveur', 'ip_locale', (v) => v === '192.168.1.10', 'L’adresse locale de votre serveur'],
  ['catalogue', 'matiere', (v) => v === 'Matière à préciser', 'La matière des produits'],
];

const DOUBLE_CLIC = '👉 Voici votre site. Double-cliquez un texte pour le réécrire.';

// Rubrique : [titre, consigne, indication au-dessus de l'aperçu].
const GUIDES = {
  theme: ['Choisissez l’apparence', 'Cliquez un thème, puis ajustez les couleurs si vous le souhaitez.', DOUBLE_CLIC],
  identite: ['Présentez votre boutique', 'Ces informations s’affichent sur le site et dans les mentions légales.', DOUBLE_CLIC],
  catalogue: ['Que vendez-vous ?',
    'Nommez vos catégories. Les produits, prix et photos s’ajouteront sur votre site, dans l’espace administrateur.', DOUBLE_CLIC],
  blocs: ['Composez vos pages', 'Une page est une pile de blocs. Cliquez-en un pour le modifier, ou « ＋ Ajouter un bloc ».',
    '👉 Cliquez un bloc pour le régler, double-cliquez un texte pour le réécrire, glissez pour déplacer.'],
  mise: ['Retouches fines', 'Déplacez, alignez ou masquez chaque élément.', '👉 Cliquez un élément pour le régler.'],
  entete: ['Réglez le haut du site', 'Choisissez une disposition et les liens du menu.', '👉 Cliquez un élément de l’en-tête pour le déplacer.'],
  styles: ['Changez le style d’un élément', 'Couleurs, tailles et marges, élément par élément.', '👉 Cliquez un élément pour changer son style.'],
  animations: ['Animez la page', 'Facultatif.', '👉 Cliquez un élément pour l’animer.'],
  textes: ['Changez les mots', 'Choisissez une page puis réécrivez : le texte en cours est encadré en orange.', DOUBLE_CLIC],
  boutique: ['Livraison et paiement', 'Choisissez les pays et les tarifs. Vous pourrez les changer plus tard.', DOUBLE_CLIC],
  publicite: ['Annonces et publicité', 'Facultatif.', DOUBLE_CLIC],
  serveur: ['Réglages techniques', 'Utiles pour la mise en ligne seulement. Les valeurs proposées conviennent le plus souvent.', DOUBLE_CLIC],
  generer: ['Récupérez votre site', 'Complétez ce qui est signalé, puis téléchargez.', DOUBLE_CLIC],
};

export function creerAssistant({
  form, themes, vignette, categories, partirDe, onglet, telecharger, modeles, travailGarde, reprendre,
}) {
  let choisi;
  let famille = '';

  const manques = () => A_COMPLETER.filter(([, champ, test]) => test(form.elements[champ].value.trim()));

  function etat(actif) {
    const liste = manques();
    for (const b of $('onglets').children) {
      b.classList.toggle('a-completer', liste.some(([rubrique]) => rubrique === b.dataset.onglet));
    }
    $('manques').replaceChildren(...(liste.length ? liste.map(([rubrique, champ, , libelle]) => {
      const lien = el('button', { type: 'button', textContent: `${libelle} →` });
      lien.addEventListener('click', () => {
        onglet(rubrique);
        const cible = form.elements[champ];
        const volet = cible.closest('details');
        if (volet) volet.open = true;
        cible.focus();
      });
      return el('li', {}, lien);
    }) : [el('li', { textContent: '✅ Tout est rempli.' })]));
    const simple = document.body.classList.contains('simple');
    const courante = actif === 'mise' ? 'blocs' : actif;
    const visibles = [...$('onglets').children]
      .filter((b) => !simple || !b.hasAttribute('data-avance') || b.dataset.onglet === courante);
    const rang = visibles.findIndex((b) => b.dataset.onglet === courante);
    const [titre, texte, indice] = GUIDES[actif] || GUIDES.theme;
    $('guide_etape').textContent = `Étape ${rang + 1} sur ${visibles.length}`;
    $('guide_titre').textContent = titre;
    $('guide_texte').textContent = texte;
    $('indice').textContent = indice;
    for (const [id, pas, signe] of [['precedent', -1, '← '], ['suivant', 1, ' →']]) {
      const voisin = visibles[rang + pas];
      $(id).hidden = !voisin;
      if (!voisin) continue;
      $(id).textContent = pas < 0 ? signe + voisin.textContent : voisin.textContent + signe;
      $(id).onclick = () => onglet(voisin.dataset.onglet);
    }
  }

  function galerie() {
    const familles = { '': 'Tous', classique: 'Classiques', immersif: 'Immersifs', anime: 'Animés' };
    $('accueil_familles').replaceChildren(...Object.entries(familles).map(([cle, titre]) => {
      const b = el('button', { type: 'button', textContent: titre });
      b.setAttribute('aria-pressed', String(cle === famille));
      b.addEventListener('click', () => { famille = cle; galerie(); });
      return b;
    }));
    $('accueil_themes').replaceChildren(...Object.entries(themes())
      // Un thème animé peut aussi être immersif : il figure alors dans les deux familles.
      .filter(([, t]) => !famille || t.categorie === famille || (famille === 'immersif' && t.immersif))
      .map(([cle, t]) => {
        const carte = vignette(cle, t);
        carte.addEventListener('click', () => formulaire(cle));
        return carte;
      }));
  }

  // Chaque écran est une étape de l'historique : précédent et suivant restent dans le studio.
  function inscrire(etat) {
    const actuel = history.state;
    if (actuel && ['vue', 'onglet', 'theme'].every((cle) => actuel[cle] === etat[cle])) return;
    // Boutique créée : le formulaire de départ cède sa place, sans quoi « précédent » y ramènerait.
    const remplacer = !actuel || (actuel.vue === 'infos' && etat.vue === 'editeur');
    history[remplacer ? 'replaceState' : 'pushState'](etat, '');
  }

  const noter = (nom) => { if ($('accueil').hidden) inscrire({ vue: 'editeur', onglet: nom }); };

  function etape(nom) {
    for (const s of $('accueil').querySelectorAll('[data-etape]')) s.hidden = s.dataset.etape !== nom;
    $('accueil').scrollTop = 0;
  }

  function formulaire(cle, retour) {
    choisi = cle;
    $('accueil_choisi').textContent = `Thème « ${themes()[cle].nom} »`;
    etape('infos');
    if (retour !== true) inscrire({ vue: 'infos', theme: cle });
    $('a_nom').focus();
  }

  // « retour » : l'écran vient de l'historique, il n'y est pas ajouté.
  async function ouvrir({ retour = false } = {}) {
    const { modeles: noms, themes: habillages } = await modeles();
    const existants = noms.filter((nom) => nom !== 'base');
    const carteExemple = (nom) => {
      const court = nom.replace(/^exemple-/, '');
      const titre = court[0].toUpperCase() + court.slice(1);
      const b = el('button', { type: 'button', className: 'exemple' }, el('strong', { textContent: titre }),
        el('img', { src: `/exemples/${court}.webp`, alt: `Aperçu de la boutique ${titre}`, width: 160, height: 160 }));
      b.addEventListener('click', async () => {
        await partirDe(nom);
        fermer();
        onglet('theme');
      });
      return b;
    };
    const groupes = Object.entries({ classique: 'Classiques', immersif: 'Immersifs', anime: 'Animés' })
      .flatMap(([categorie, titre]) => {
        const membres = existants.filter((nom) => themes()[habillages[nom]]?.categorie === categorie);
        return membres.length ? [el('h4', { textContent: titre }),
          el('div', { className: 'exemples' }, ...membres.map(carteExemple))] : [];
      });
    $('accueil_modeles').replaceChildren(...groupes);
    // Accueil fermé : une boutique est ouverte dans l'éditeur, on y retourne sans la recharger.
    const enCours = $('accueil').hidden;
    const fiche = travailGarde();
    const fichier = el('button', { type: 'button', textContent: 'Ouvrir un projet' });
    fichier.addEventListener('click', () => $('fichier_projet').click());
    const info = el('button', { type: 'button', className: 'info', textContent: 'i', title: 'Quel fichier ouvrir ?' });
    info.setAttribute('aria-label', 'Quel fichier ouvrir ?');
    info.addEventListener('click', () => $('projet_dialogue').showModal());
    const actions = [el('span', { className: 'ouvrir-projet' }, fichier, info)];
    // Le travail gardé vient du navigateur du visiteur : rien n'est conservé sur le serveur.
    if (enCours || fiche) {
      const b = el('button', { type: 'button', textContent: enCours ? '← Revenir à ma boutique' : `Reprendre « ${fiche.site.nom} »` });
      b.addEventListener('click', async () => {
        fermer();
        if (enCours) {
          noter($('onglets').querySelector('[aria-selected=true]').dataset.onglet);
          return;
        }
        await reprendre(fiche);
        onglet('theme');
      });
      actions.unshift(b);
    }
    $('accueil_reprise').replaceChildren(el('span', { textContent: 'ou' }), ...actions);
    galerie();
    $('accueil').hidden = false;
    etape('themes');
    if (!retour) inscrire({ vue: 'themes' });
  }

  const fermer = () => { $('accueil').hidden = true; };

  async function demarrer() {
    const avant = history.state;
    await ouvrir({ retour: true });
    const fiche = travailGarde();
    const revenu = performance.getEntriesByType('navigation')[0]?.type === 'back_forward';
    // Parti du site puis revenu : la boutique en cours est rouverte là où elle en était.
    if (revenu && avant?.vue === 'editeur' && fiche) {
      fermer();
      await reprendre(fiche);
      onglet(avant.onglet);
    } else history.replaceState({ vue: 'themes' }, '');
  }

  addEventListener('popstate', ({ state }) => {
    if (!state) return;
    for (const dialogue of document.querySelectorAll('dialog[open]')) dialogue.close();
    if (state.vue === 'editeur') {
      fermer();
      onglet(state.onglet);
    } else if (state.vue === 'infos') {
      $('accueil').hidden = false;
      formulaire(state.theme, true);
    } else ouvrir({ retour: true });
  });

  async function creer(direct) {
    if (!$('a_form').reportValidity()) return;
    const nom = $('a_nom').value.trim();
    const slug = simplifier(nom, /[^a-z0-9]+/g) || 'boutique';
    const identifiant = (/^[a-z]/.test(slug) ? slug : `site-${slug}`).padEnd(2, '0').slice(0, 30).replace(/-+$/, '');
    const produits = {};
    for (const libelle of $('a_categories').value.split(/[\n,]/).map((l) => l.trim()).filter(Boolean)) {
      const base = simplifier(libelle, /[^a-z]+/g) || 'autre';
      let cle = base;
      for (let i = 0; cle in produits; i += 1) cle = `${base}-${'bcdefghijklmnopqrstuvwxyz'[i % 25]}`;
      produits[cle] = libelle;
    }
    const boutons = [$('a_personnaliser'), $('a_generer'), $('a_retour')];
    const libelle = $('a_personnaliser').textContent;
    for (const b of boutons) b.disabled = true;
    $('a_personnaliser').textContent = '⏳ Préparation de votre boutique…';
    try {
      await partirDe('base', choisi, () => {
        const valeurs = {
          nom, identifiant, depot: '', enseigne: '',
          domaine: $('a_domaine').value.trim().toLowerCase() || `${slug}.example`,
          contact: $('a_contact').value.trim(),
        };
        for (const [champ, valeur] of Object.entries(valeurs)) form.elements[champ].value = valeur;
        if (Object.keys(produits).length) {
          form.elements.categories.value = Object.entries(produits).map(([k, v]) => `${k} = ${v}`).join('\n');
          categories();
        }
      });
    } finally {
      for (const b of boutons) b.disabled = false;
      $('a_personnaliser').textContent = libelle;
    }
    fermer();
    $('a_form').reset();
    onglet(direct ? 'generer' : 'identite');
    if (direct) await telecharger();
  }

  function mode(expert) {
    document.body.classList.toggle('simple', !expert);
    $('mode').textContent = expert ? '← Revenir au mode simple' : '⚙ Tous les réglages';
  }

  mode(localStorage.getItem('mode') === 'expert');
  $('mode').addEventListener('click', () => {
    const expert = document.body.classList.contains('simple');
    localStorage.setItem('mode', expert ? 'expert' : 'simple');
    mode(expert);
    const actif = $('onglets').querySelector('[aria-selected=true]');
    onglet(!expert && actif.hasAttribute('data-avance') ? 'theme' : actif.dataset.onglet);
  });
  $('voir_aide').addEventListener('click', () => $('aide_dialogue').showModal());
  $('voir_conditions').addEventListener('click', () => $('conditions_dialogue').showModal());
  $('info_projet').addEventListener('click', () => $('projet_dialogue').showModal());
  $('a_domaine').pattern = DOMAINE;
  $('a_retour').addEventListener('click', () => history.back());
  $('a_form').addEventListener('submit', (event) => {
    event.preventDefault();
    creer(event.submitter?.id === 'a_generer');
  });
  $('nouveau').addEventListener('click', ouvrir);

  return { demarrer, etat, noter };
}

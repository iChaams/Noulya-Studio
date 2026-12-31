import { creerAssistant } from './assistant.js';
import { creerBoutique } from './boutique.js';
import { creerEditeur } from './editeur.js';
import { creerServeur } from './serveur.js';
import { ajouterAuZip } from './zip.js';
import { bilan, etapes, fichierStatut, resume, signe } from './statut.js';

const $ = (id) => document.getElementById(id);
const form = $('formulaire');
const COULEURS = {
  fond: 'Fond', carte: 'Cartes', texte: 'Texte', attenue: 'Texte atténué', accent: 'Boutons', or: 'Dorure',
  ligne: 'Lignes', surface: 'Surfaces', bordure_champ: 'Champs',
};

let modele;
let modifications = {};
let images = {};
let attente;
let themes = {};
let disposition = {};
let entete;
let choix = '';
let blocs = [];
let editeur;
let assistant;
let reglagesServeur;
let reglagesBoutique;
let rubrique = 'theme';

const el = (balise, props = {}, ...enfants) => {
  const noeud = Object.assign(document.createElement(balise), props);
  noeud.append(...enfants);
  return noeud;
};

async function api(chemin, corps) {
  const res = await fetch(chemin, corps && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  }).catch(() => {
    throw new Error('Noulya Studio ne répond pas : vérifiez votre connexion, puis actualisez la page.');
  });
  const donnees = await res.json();
  if (!res.ok) throw new Error(donnees.error);
  return donnees;
}

function message(texte, erreur = false) {
  $('message').textContent = texte;
  $('message').hidden = !texte;
  $('message').classList.toggle('erreur', erreur);
}

const paires = (texte) => Object.fromEntries(texte.split('\n').map((l) => l.trim()).filter(Boolean).map((ligne) => {
  const [cle, ...reste] = ligne.split('=');
  return [cle.trim(), reste.join('=').trim()];
}));
const lignes = (objet) => Object.entries(objet).map(([k, v]) => `${k} = ${v}`).join('\n');

const MENTIONS = ['adresse', 'siret', 'forme', 'produits', 'delai', 'mediateur', 'tva_taux', 'tva_numero',
  'exclusions', 'directeur', 'hebergeur', 'journaux'];

function demande() {
  const v = (nom) => form.elements[nom].value.trim();
  const theme = Object.fromEntries([...Object.keys(COULEURS), 'police_titres'].map((k) => [k, v(k)]));
  const { infra, variables } = reglagesServeur.donnees();
  const autres = v('autres_sites');
  const prives = new Set(modele.serveur.variables.filter((x) => x.secret).map((x) => x.cle));
  return {
    source: $('modeles').value,
    variables: Object.fromEntries(Object.entries(variables).filter(([cle]) => !prives.has(cle))),
    site: {
      identifiant: v('identifiant'), domaine: v('domaine'), nom: v('nom'), depot: v('depot'), contact: v('contact'),
      enseigne: v('enseigne'),
      editeur: {
        nom: v('editeur'), ville: v('ville'),
        ...Object.fromEntries(MENTIONS.map((k) => [k, v(`legal_${k}`)]).filter(([, x]) => x)),
      },
      serveur: {
        ip_locale: v('ip_locale'),
        ...((autres || 'autres_sites' in modele.site.serveur) && { autres_sites: autres }),
        ...(v('selecteur_dkim') && { selecteur_dkim: v('selecteur_dkim') }),
      },
      infra,
      boutique: reglagesBoutique.donnees(),
      modele_theme: v('modele_theme'),
      theme,
      css: v('css'),
      mise_en_page: disposition,
      ...editeur.donnees(),
      entete,
      animations: v('animations'),
      promo: Object.fromEntries(['bandeau', 'lien', 'pastille'].map((k) => [k, v(`promo_${k}`)]).filter(([, x]) => x)),
      publicite: {
        editeur: v('pub_editeur'),
        emplacements: ['index', 'catalogue', 'produit'].filter((p) => v(`pub_${p}`) === 'oui'),
      },
      catalogue: {
        categories: paires(v('categories')), matiere: v('matiere'), finitions: paires(v('finitions')),
        categorie_guide: v('categorie_guide'),
      },
    },
    textes: modifications,
    images: { ...('banniere' in images ? { ...images, banniere: bannieres[images.banniere] } : images), ...editeur.images() },
  };
}

function afficherPage() {
  // « replace » : l'aperçu n'ajoute rien à l'historique du navigateur.
  $('cadre').contentWindow.location.replace(`${APERCU}${$('vue').value}`);
}

// Les pages de l'aperçu sont rangées dans le navigateur, où « sw.js » les sert sous /preview/.
const APERCU = '/preview/';
const pret = navigator.serviceWorker
  ? navigator.serviceWorker.register('/__sw.js').then(() => navigator.serviceWorker.ready)
  : Promise.reject(new Error('Aperçu impossible dans ce navigateur : il faut HTTPS (ou 127.0.0.1), hors navigation privée.'));
pret.catch(() => {});
let file = Promise.resolve();
let dernier = 0;

const octets = (texte) => Uint8Array.from(atob(texte), (c) => c.charCodeAt(0));

async function ranger(fichiers, demo) {
  await pret;
  const cache = await caches.open('apercu');
  const gardes = new Set();
  const ecrire = async (nom, contenu) => {
    const adresse = new URL(APERCU + nom, location.origin).pathname;
    gardes.add(adresse);
    await cache.put(adresse, new Response(contenu));
  };
  for (const [chemin, contenu] of Object.entries(fichiers)) {
    await ecrire(chemin, typeof contenu === 'string' ? contenu : octets(contenu.b64));
  }
  await ecrire('__donnees', JSON.stringify(demo));
  for (const requete of await cache.keys()) {
    if (!gardes.has(new URL(requete.url).pathname)) await cache.delete(requete);
  }
}

// Un rangement à la fois, dans l'ordre des demandes.
function deposer(fichiers, demo) {
  const suite = file.then(() => ranger(fichiers, demo));
  file = suite.catch(() => {});
  return suite;
}

async function actualiser(retenir = true) {
  attente = undefined;
  if (retenir) memoriser();
  const numero = dernier += 1;
  try {
    const { fichiers, demo, restes, plans, avertissements } = await api('/api/apercu', demande());
    if (numero !== dernier) return;
    await deposer(fichiers, demo);
    reglagesServeur.avertir(avertissements);
    editeur.plans(plans);
    message(restes.length ? `Mots interdits encore présents : ${restes.join(', ')}` : '');
    afficherPage();
    for (const vignette of document.querySelectorAll('#images img, #logo img')) {
      const svg = fichiers[vignette.dataset.nom];
      if (typeof svg === 'string') vignette.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }
    if (historique.length > 1) garder();
  } catch (err) {
    message(err.message, true);
  }
}

// Travail gardé dans le navigateur et dans le fichier projet : jamais les secrets (« demande » les écarte).
function projet() {
  const { source, site, textes, images: choisies, variables } = demande();
  return { format: 'boutique-projet', version: 1, source, site, textes, images: choisies, variables };
}

// Les secrets saisis : ils restent dans le navigateur.
function secrets() {
  const { variables } = reglagesServeur.donnees();
  return modele.serveur.variables.filter((x) => x.secret && variables[x.cle]?.trim()).map((x) => {
    const valeur = variables[x.cle].trim();
    if (!new RegExp(`^(?:${x.motif})$`).test(valeur) || /['\x00-\x1f]/.test(valeur)) {
      throw new Error(`${x.titre} : valeur invalide.`);
    }
    return [x.cle, valeur];
  });
}

// Le .env préparé par le serveur, complété des secrets.
function completerEnv(env, saisis) {
  const lignes = env.replace(/\n$/, '').split('\n');
  for (const [cle, valeur] of saisis) {
    const ligne = /^[A-Za-z0-9_.,@:/+=-]*$/.test(valeur) ? `${cle}=${valeur}` : `${cle}='${valeur}'`;
    const i = lignes.findIndex((l) => l.startsWith(`${cle}=`));
    if (i < 0) lignes.push(ligne);
    else lignes[i] = ligne;
  }
  return `${lignes.join('\n')}\n`;
}

function garder() {
  try {
    localStorage.setItem('projet', JSON.stringify(projet()));
  } catch {
    localStorage.removeItem('projet'); // Images trop lourdes pour le navigateur.
  }
}

function travailGarde() {
  try {
    return JSON.parse(localStorage.getItem('projet'));
  } catch {
    return null;
  }
}

async function reprendre(fiche) {
  const repris = await api('/api/projet', fiche);
  clearTimeout(attente);
  $('modeles').value = fiche.source;
  await charger(fiche.source, repris, fiche);
  garder();
}

async function previsualiser() {
  // Ouvert avant toute attente, sinon le navigateur bloque la fenêtre.
  const fenetre = open('', 'apercu-boutique');
  if (!fenetre) throw new Error('Autorisez les fenêtres surgissantes pour prévisualiser.');
  if (attente) {
    clearTimeout(attente);
    await actualiser();
  }
  await pret;
  fenetre.location = `${APERCU}${$('vue').value}`;
}

const vitrine = () => reglagesServeur.donnees().infra.mode_prod === 'vitrine';

const points = () => bilan({
  valeur: (nom) => form.elements[nom]?.value.trim() || '',
  variables: reglagesServeur.donnees().variables,
  vitrine: vitrine(),
  relais: reglagesBoutique.relais(),
});

const projetStatut = () => ({
  nom: form.elements.nom.value.trim(),
  identifiant: form.elements.identifiant.value.trim(),
  domaine: form.elements.domaine.value.trim(),
  vitrine: vitrine(),
});

// Fenêtre de confirmation : ce qui est prêt, ce qui manque ; vrai si l'utilisateur confirme.
function confirmer(liste) {
  const fenetre = $('statut_dialogue');
  $('statut_titre').textContent = resume(liste);
  $('statut_points').replaceChildren(...liste.map((p) => {
    const contenu = [`${signe(p)} ${p.libelle}`, ...(p.detail && !p.ok ? [el('small', { textContent: p.detail })] : [])];
    if (p.ok) return el('li', {}, ...contenu);
    const lien = el('button', { type: 'button' }, ...contenu);
    lien.addEventListener('click', () => {
      fenetre.close();
      assistant.aller(p);
    });
    return el('li', {}, lien);
  }));
  $('statut_etapes').replaceChildren(...etapes(projetStatut()).map((e) => el('li', { textContent: e })));
  fenetre.returnValue = '';
  fenetre.showModal();
  return new Promise((ok) => fenetre.addEventListener('close', () => ok(fenetre.returnValue === 'ok'), { once: true }));
}

async function telecharger() {
  const saisis = secrets();
  const liste = points();
  if (!await confirmer(liste)) return;
  message('Préparation du fichier…');
  const statut = fichierStatut(liste, projetStatut());
  const corps = demande();
  const res = await fetch('/api/telecharger', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  }).catch(() => {
    throw new Error('Le serveur de Noulya Studio ne répond pas.');
  });
  if (!res.ok) throw new Error((await res.json()).error);
  const nom = `${corps.site.identifiant}.zip`;
  let zip = await ajouterAuZip(await res.blob(), `${corps.site.identifiant}/STATUT.md`, statut);
  const { adresse, siret } = corps.site.editeur;
  const avecEnv = saisis.length > 0 || Object.keys(corps.variables).length > 0 || Boolean(adresse && siret);
  if (avecEnv) {
    const env = new TextDecoder().decode(octets(res.headers.get('X-Env')));
    zip = await ajouterAuZip(zip, `${corps.site.identifiant}/.env`, completerEnv(env, saisis));
  }
  const lien = el('a', { href: URL.createObjectURL(zip), download: nom });
  document.body.append(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(lien.href), 60000);
  garder();
  const reelle = saisis.some(([cle, valeur]) => cle === 'STRIPE_SECRET_KEY' && valeur.startsWith('sk_live_'));
  message(`« ${nom} » téléchargé. Décompressez-le puis suivez DEPLOIEMENT.md.${
    avecEnv ? ' Son .env peut contenir vos secrets : ne le partagez pas.' : ''}${
    reelle ? ' Attention : la clé Stripe est réelle, les paiements le seront aussi sur le site de test.' : ''}`);
}

async function voirCode() {
  const { fichiers } = await api('/api/code', demande());
  const liste = $('code_fichiers');
  const ouvert = Object.hasOwn(fichiers, liste.value) ? liste.value : 'DEPLOIEMENT.md';
  liste.replaceChildren(...Object.keys(fichiers).map((chemin) => el('option', { value: chemin, textContent: chemin })));
  liste.onchange = () => {
    $('code_contenu').textContent = fichiers[liste.value] ?? 'Fichier binaire : non affiché.';
    $('code_contenu').scrollTo(0, 0);
  };
  liste.value = ouvert;
  liste.onchange();
  $('code').showModal();
}

const planifier = () => {
  assistant.etat(rubrique);
  clearTimeout(attente);
  attente = setTimeout(actualiser, 500);
};

function categories() {
  const liste = paires(form.elements.categories.value);
  const guide = form.elements.categorie_guide;
  const choisi = guide.value;
  guide.replaceChildren(el('option', { value: '', textContent: 'Aucune' }),
    ...Object.entries(liste).map(([value, textContent]) => el('option', { value, textContent })));
  guide.value = Object.hasOwn(liste, choisi) ? choisi : '';

  const [logo, ...illustrations] = ['logo.svg', ...Object.keys(liste).map((k) => `art-${k}.svg`)].map((nom) => {
    const vignette = el('img', { alt: '' });
    vignette.dataset.nom = nom;
    const champ = el('input', { type: 'file', accept: '.svg,image/svg+xml' });
    champ.addEventListener('change', async (event) => {
      event.stopPropagation();
      if (!champ.files[0]) return;
      images[nom] = await champ.files[0].text();
      planifier();
      vignette.src = URL.createObjectURL(champ.files[0]);
    });
    return el('tr', {}, el('td', {}, vignette), el('td', {}, nom), el('td', {}, champ));
  });
  $('logo').replaceChildren(logo);
  $('images').replaceChildren(...illustrations);
}

function vignetteTheme(cle, t) {
  const carte = el('button', { type: 'button', className: 'theme', title: t.description },
    el('strong', { textContent: t.nom }), apercuTheme(t, t.fond && `/theme-fond/${cle}.svg`),
    el('small', { textContent: t.description }));
  carte.dataset.theme = cle;
  return carte;
}

function apercuTheme({ couleurs: c, entete: e, banniere }, fond) {
  const NS = 'http://www.w3.org/2000/svg';
  const dessin = document.createElementNS(NS, 'svg');
  dessin.setAttribute('viewBox', '0 0 100 62');
  const rect = (x, y, width, height, fill) => {
    const r = document.createElementNS(NS, 'rect');
    for (const [k, val] of Object.entries({ x, y, width, height, fill, rx: 1 })) r.setAttribute(k, val);
    dessin.append(r);
  };
  rect(0, 0, 100, 62, c.fond);
  const image = (y, height) => {
    const i = document.createElementNS(NS, 'image');
    for (const [k, val] of Object.entries({ x: 0, y, width: 100, height, href: fond, preserveAspectRatio: 'xMidYMid slice' })) {
      i.setAttribute(k, val);
    }
    dessin.append(i);
  };
  const cote = e.position !== 'haut';
  const x0 = e.position === 'gauche' ? 28 : 4;
  const largeur = cote ? 68 : 92;
  if (cote) rect(e.position === 'gauche' ? 0 : 76, 0, 24, 62, c.surface);
  const tailles = { marque: 18, recherche: 28, compte: 9, panier: 5, menu: e.menu === 'bouton' ? 7 : 36 };
  // La vignette reste schématique : un élément ancré prend la ligne et la position de sa cible.
  const racine = (i) => (i.ancre ? racine(e.elements.find((x) => x.id === i.ancre.split(':')[1])) : i);
  const elements = e.elements.filter((i) => i.visible).map((i) => ({ ...i, ligne: racine(i).ligne, position: racine(i).position }));
  for (const item of elements) {
    const rang = elements.filter((i) => i.ligne === item.ligne && i.position === item.position);
    if (cote) {
      rect((e.position === 'gauche' ? 3 : 79), 4 + elements.indexOf(item) * 8, item.id === 'menu' ? 16 : 18, 4,
        item.id === 'marque' ? c.or : c.attenue);
      continue;
    }
    const w = tailles[item.id];
    const n = rang.indexOf(item);
    const x = item.position === 'gauche' ? 4 + n * (w + 2) : item.position === 'centre' ? 50 - w / 2 : 96 - w - n * 11;
    rect(x, 3 + (item.ligne - 1) * 6, w, 3.5, item.id === 'marque' ? c.or : c.attenue);
  }
  const haut = cote ? 5 : 4 + 6 * Math.max(...e.elements.filter((i) => i.visible).map((i) => i.ligne), 0);
  if (fond) {
    image(haut + 1, 60 - haut);
    rect(28, haut + 14, 44, 5, '#fff');
    rect(39, haut + 24, 22, 5, c.accent);
    return dessin;
  }
  if (banniere === 'plein') {
    rect(x0, haut + 2, largeur, 26, c.texte);
    rect(x0 + 5, haut + 12, 40, 5, '#fff');
    rect(x0 + 5, haut + 20, 14, 4, c.or);
  } else if (banniere === 'cote') {
    rect(x0, haut + 2, largeur, 24, c.surface);
    rect(x0 + largeur / 2, haut + 2, largeur / 2, 24, c.ligne);
    rect(x0 + 4, haut + 8, 28, 4, c.texte);
    rect(x0 + 4, haut + 17, 16, 4, c.accent);
  } else if (banniere === 'dessous') {
    rect(50 - 22, haut + 3, 44, 4, c.texte);
    rect(50 - 8, haut + 9, 16, 3, c.accent);
    rect(x0, haut + 15, largeur, 13, c.accent);
  } else {
    rect(x0, haut + 2, largeur, 14, c.surface);
    rect(x0 + 4, haut + 6, 24, 3, c.texte);
    rect(x0 + 4, haut + 11, 12, 3, c.accent);
  }
  const bas = haut + (!banniere || banniere === 'haut' ? 20 : 31);
  for (let i = 0; i < 3; i += 1) rect(x0 + i * (largeur / 3), bas, largeur / 3 - 3, 20, c.ligne);
  return dessin;
}

function listerThemes(choisi) {
  const champ = form.elements.modele_theme;
  champ.replaceChildren(...Object.entries(themes)
    .map(([value, { nom }]) => el('option', { value, textContent: nom })));
  champ.value = choisi;
  const vignette = ([cle, t]) => {
    const carte = vignetteTheme(cle, t);
    carte.setAttribute('aria-pressed', String(cle === choisi));
    carte.addEventListener('click', () => appliquerTheme(cle));
    return carte;
  };
  $('themes').replaceChildren(...Object.entries(CATEGORIES_THEMES).flatMap(([categorie, titre]) => {
    const groupe = Object.entries(themes).filter(([, t]) => t.categorie === categorie);
    return [el('h4', { textContent: `${titre} (${groupe.length})` }), ...groupe.map(vignette)];
  }));
}

const CATEGORIES_THEMES = { immersif: 'Immersifs', anime: 'Animés', classique: 'Classiques' };

// Choisir un thème reprend ses couleurs, son en-tête et ses animations.
function appliquerTheme(cle) {
  const choisi = themes[cle];
  listerThemes(cle);
  for (const [nom, valeur] of Object.entries(choisi.couleurs)) {
    if (form.elements[nom]) form.elements[nom].value = valeur;
  }
  form.elements.animations.value = choisi.animations;
  entete = structuredClone(choisi.entete);
  afficherEntete();
  planifier();
}

const NOMS_ENTETE = { marque: 'Logo et nom', recherche: 'Recherche', compte: 'Espace client', panier: 'Panier', menu: 'Menu' };
const LIENS = { accueil: 'Accueil', catalogue: 'Catalogue', categories: 'Catégories', presentation: 'Présentation', contact: 'Contact' };
const POSITIONS = { gauche: 'Gauche', centre: 'Centre', droite: 'Droite' };
const COTES = { gauche: 'À gauche de', droite: 'À droite de', dessus: 'Au-dessus de', dessous: 'En dessous de' };
const PLACEMENTS = { ...COTES, dedans: 'Dans' };
const TAILLES = { '': 'Thème', contenu: 'Selon le contenu', parent: 'Selon le parent' };
const BOITE = {
  sens: ['Sens', { rangee: 'En ligne', colonne: 'En colonne' }],
  justifier: ['Répartition', { debut: 'Au début', centre: 'Au centre', fin: 'À la fin', espace: 'Espacés' }],
  aligner: ['Alignement', { centre: 'Centré', debut: 'Au début', fin: 'À la fin', etirer: 'Étiré' }],
};
const estBoite = (cle) => /(^|[/:])boite-\d+$/.test(cle);
const nomEntete = (id) => NOMS_ENTETE[id] || `Panneau ${id.split('-')[1]}`;

// Vrai si ancrer « cle » à « cible » ferait une boucle.
const boucle = (cle, cible, ancreDe) => {
  for (let k = cible, n = 0; k && n < 100; k = ancreDe(k).split(':')[1], n += 1) if (k === cle) return true;
  return false;
};

function ancrage(valeur, cibles, action) {
  const champ = el('select', { className: 'ancre', title: 'Ancrage' }, el('option', { value: '', textContent: 'Place libre' }),
    ...Object.entries(PLACEMENTS).map(([cote, libelle]) => el('optgroup', { label: libelle },
      ...cibles.filter(([cible]) => cote !== 'dedans' || estBoite(cible))
        .map(([cible, nom]) => el('option', { value: `${cote}:${cible}`, textContent: `${libelle} : ${nom}` })))));
  champ.value = valeur;
  champ.addEventListener('input', (event) => {
    event.stopPropagation();
    action(champ.value);
  });
  return champ;
}

const liste = (valeurs, valeur, action) => {
  const champ = el('select', {}, ...Object.entries(valeurs).map(([value, textContent]) => el('option', { value, textContent })));
  champ.value = valeur;
  champ.addEventListener('input', (event) => {
    event.stopPropagation();
    action(champ.value);
  });
  return champ;
};

const caseACocher = (valeur, action) => {
  const champ = el('input', { type: 'checkbox', checked: valeur });
  champ.addEventListener('input', (event) => {
    event.stopPropagation();
    action(champ.checked);
  });
  return champ;
};

const fleches = (monter, descendre) => {
  const fleche = (textContent, title, action) => {
    const b = el('button', { type: 'button', textContent, title, disabled: !action });
    b.addEventListener('click', (event) => {
      event.stopPropagation();
      action();
    });
    return b;
  };
  return el('td', { className: 'fleches' }, fleche('▲', 'Monter', monter), fleche('▼', 'Descendre', descendre));
};

function ligne(cle, masque, ...cellules) {
  const tr = el('tr', { className: `${cle === choix ? 'choisi' : ''} ${masque ? 'masque' : ''}` }, ...cellules);
  tr.dataset.cle = cle;
  tr.addEventListener('click', (event) => {
    if (event.target.closest('select, input, button')) return;
    choisir(cle);
    envoyer({ cle });
  });
  return tr;
}

function choisir(cle) {
  choix = cle;
  for (const tr of document.querySelectorAll('tr[data-cle]')) tr.classList.toggle('choisi', tr.dataset.cle === cle);
  for (const n of document.querySelectorAll('.puce')) n.classList.toggle('choisi', `entete:${n.dataset.id}` === cle);
  afficherSections();
  afficherFiches();
}

const champFiche = (nom, valeurs, valeur, action) => el('label', {}, nom, liste(valeurs, valeur, action));

// Réglages de l'élément sélectionné : taille et, pour un panneau, disposition de son contenu.
function afficherFiches() {
  const fiche = (cible, titre, champs, supprimer) => {
    const bouton = supprimer ? el('button', { type: 'button', textContent: 'Dissocier le panneau' }) : null;
    bouton?.addEventListener('click', supprimer);
    $(cible).replaceChildren(...(titre ? [el('strong', { textContent: titre }), ...champs, ...(bouton ? [bouton] : [])] : []));
  };
  const item = choix.startsWith('entete:') && element(choix.slice(7));
  if (item) {
    const changer = (cle) => (valeur) => changerEntete(() => {
      if (valeur) item[cle] = valeur;
      else delete item[cle];
    });
    fiche('fiche_entete', nomEntete(item.id), [
      champFiche('Largeur', TAILLES, item.largeur || '', changer('largeur')),
      champFiche('Hauteur', TAILLES, item.hauteur || '', changer('hauteur')),
      ...(estBoite(item.id) ? Object.entries(BOITE).map(([cle, [nom, valeurs]]) => champFiche(nom, valeurs,
        item[cle] || Object.keys(valeurs)[0], changer(cle))) : []),
    ], estBoite(item.id) && (() => supprimerBoite(item)));
  } else fiche('fiche_entete');

  const bloc = blocs.find((b) => b.cle === choix);
  if (bloc) {
    const changer = (groupe) => (valeur) => changerBloc((r) => { (r[groupe] ??= {})[bloc.cle] = valeur; });
    fiche('fiche_bloc', `${bloc.nom} ${bloc.texte.slice(0, 24)}`, [
      champFiche('Largeur', TAILLES, reglages().largeurs?.[bloc.cle] ?? bloc.largeur, changer('largeurs')),
      champFiche('Hauteur', TAILLES, reglages().hauteurs?.[bloc.cle] ?? bloc.hauteur, changer('hauteurs')),
      ...(bloc.boite ? Object.entries(BOITE).map(([cle, [nom, valeurs]]) => {
        const actuel = () => ({ ...bloc.boite, ...reglages().boites?.[bloc.cle] });
        return champFiche(nom, valeurs, actuel()[cle],
          (valeur) => changerBloc((r) => { (r.boites ??= {})[bloc.cle] = { ...actuel(), [cle]: valeur }; }));
      }) : []),
    ], bloc.boite && (() => supprimerBoiteBloc(bloc.cle)));
  } else fiche('fiche_bloc');
}

const numeroBoite = (cles) => 1 + Math.max(0, ...cles.filter(estBoite).map((c) => Number(c.split('-').pop())));

function ajouterBoite() {
  const id = `boite-${numeroBoite(entete.elements.map((e) => e.id))}`;
  const voisin = choix.startsWith('entete:') && element(choix.slice(7));
  changerEntete(() => entete.elements.push({ id, ligne: voisin?.ligne ?? 3, position: voisin?.position ?? 'centre', visible: true }));
  choisir(`entete:${id}`);
}

function supprimerBoite(boite) {
  changerEntete(() => {
    for (const e of entete.elements.filter((x) => x.ancre?.endsWith(`:${boite.id}`))) {
      if (boite.ancre) e.ancre = boite.ancre;
      else delete e.ancre;
      Object.assign(e, { ligne: boite.ligne, position: boite.position });
    }
    entete.elements.splice(entete.elements.indexOf(boite), 1);
  });
  choisir('');
}

// Le panneau va dans le bloc choisi s'il contient des éléments, sinon juste après lui.
function ajouterBoiteBloc() {
  const choisi = blocs.find((b) => b.cle === choix);
  const enfants = (cle) => blocs.filter((b) => parent(b.cle) === cle);
  let dans = '';
  if (choisi) dans = !choisi.boite && enfants(choisi.cle).length ? choisi.cle : parent(choisi.cle);
  while (dans && enfants(dans).some((b) => b.liste)) dans = parent(dans);
  const cles = [...blocs.map((b) => b.cle), ...Object.keys(reglages().boites || {})];
  const cle = `${dans ? `${dans}/` : ''}boite-${numeroBoite(cles)}`;
  changerBloc((r) => {
    (r.boites ??= {})[cle] = { sens: 'rangee' };
    if (choisi && parent(choisi.cle) === dans) {
      const nom = (c) => c.split('/').pop();
      const ordre = enfants(dans).map((b) => nom(b.cle));
      ordre.splice(ordre.indexOf(nom(choisi.cle)) + 1, 0, nom(cle));
      (r.ordre ??= {})[dans] = ordre;
    }
  });
  choix = cle;
}

function supprimerBoiteBloc(cle) {
  const boite = blocs.find((b) => b.cle === cle);
  changerBloc((r) => {
    (r.boites ??= {})[cle] = null;
    for (const b of blocs.filter((x) => (r.ancres?.[x.cle] ?? x.ancre).endsWith(`:${cle}`))) {
      (r.ancres ??= {})[b.cle] = boite?.ancre || '';
    }
    for (const groupe of ['ancres', 'largeurs', 'hauteurs', 'alignement']) delete r[groupe]?.[cle];
    if (r.masques) r.masques = r.masques.filter((c) => c !== cle);
  });
  choisir('');
}

function grouper(cles, sens) {
  if (cles.every((c) => c.startsWith('entete:'))) {
    const items = entete.elements.filter((e) => cles.includes(`entete:${e.id}`));
    if (items.length < 2) return;
    const ids = items.map((e) => e.id);
    const racine = (e) => (e.ancre ? racine(element(e.ancre.split(':')[1])) : e);
    const base = items.find((e) => !ids.includes(e.ancre?.split(':')[1])) || items[0];
    const id = `boite-${numeroBoite(entete.elements.map((e) => e.id))}`;
    const { ligne: numero, position } = racine(base);
    const boite = { id, ligne: numero, position, visible: true };
    if (base.ancre) boite.ancre = base.ancre;
    if (sens === 'colonne') boite.sens = sens;
    choix = `entete:${id}`;
    changerEntete(() => {
      entete.elements.splice(entete.elements.indexOf(items[0]), 0, boite);
      for (const e of items) e.ancre = `dedans:${id}`;
    });
    choisir(choix);
    return;
  }
  const items = blocs.filter((b) => cles.includes(b.cle));
  if (items.length !== cles.length || items.some((b) => b.liste || parent(b.cle) !== parent(items[0].cle))) {
    message('Seuls des éléments de même niveau (ou tous de l’en-tête) peuvent être groupés.', true);
    return;
  }
  const dans = parent(items[0].cle);
  const numero = numeroBoite([...blocs.map((b) => b.cle), ...Object.keys(reglages().boites || {})]);
  const cle = `${dans ? `${dans}/` : ''}boite-${numero}`;
  changerBloc((r) => {
    const ancres = (r.ancres ??= {});
    const ancreDe = (b) => ancres[b.cle] ?? b.ancre;
    const base = items.find((b) => !cles.includes(ancreDe(b).split(':')[1]));
    (r.boites ??= {})[cle] = { sens, aligner: sens === 'colonne' ? 'etirer' : 'centre' };
    if (base && ancreDe(base)) ancres[cle] = ancreDe(base);
    for (const b of items) ancres[b.cle] = `dedans:${cle}`;
    // Les éléments suivent le panneau dans l'ordre : ils restent à sa place une fois dissociés.
    const nom = (c) => c.split('/').pop();
    const freres = blocs.filter((b) => parent(b.cle) === dans);
    const ordre = freres.filter((b) => !cles.includes(b.cle)).map((b) => nom(b.cle));
    const rang = freres.indexOf(items[0]);
    ordre.splice(rang, 0, nom(cle), ...items.map((b) => nom(b.cle)));
    (r.ordre ??= {})[dans] = ordre;
  });
  choix = cle;
}

function changerEntete(action) {
  action();
  afficherEntete();
  planifier();
}

const element = (id) => entete.elements.find((e) => e.id === id);
const ancreEntete = (id) => element(id)?.ancre || '';

function deplacerEntete(id, { cible, cote: cotes, ligne: numero, position, masquer }) {
  const item = element(id);
  if (!item || id === cible) return;
  const autre = cible && element(cible);
  const dans = cotes === 'dedans' ? `dedans:${cible}` : autre?.ancre?.startsWith('dedans:') && autre.ancre;
  if (!masquer && dans && boucle(id, dans.split(':')[1], ancreEntete)) {
    message('Un panneau ne peut pas être placé dans lui-même.', true);
    return;
  }
  changerEntete(() => {
    item.visible = !masquer;
    if (masquer) return;
    const liste = entete.elements;
    if (dans) {
      item.ancre = dans;
      liste.splice(liste.indexOf(item), 1);
      if (cotes === 'dedans') liste.push(item);
      else liste.splice(liste.indexOf(autre) + (cotes === 'droite' || cotes === 'dessous' ? 1 : 0), 0, item);
    } else if (cible) {
      // La cible dépendait de l'élément déplacé : elle prend d'abord sa place.
      if (boucle(id, cible, ancreEntete)) {
        if (item.ancre) autre.ancre = item.ancre;
        else delete autre.ancre;
        Object.assign(autre, { ligne: item.ligne, position: item.position });
      }
      item.ancre = `${cotes}:${cible}`;
    } else {
      delete item.ancre;
      Object.assign(item, { ligne: numero, position });
      liste.splice(liste.indexOf(item), 1);
      liste.push(item);
    }
  });
}

function deplacerBloc(de, vers, cotes) {
  const source = blocs.find((b) => b.cle === de);
  if (!source || de === vers) return;
  if (!blocs.some((b) => b.cle === vers) || parent(de) !== parent(vers)) {
    message('Un bloc se déplace parmi les blocs de même niveau.', true);
    return;
  }
  const actuelle = (cle) => reglages().ancres?.[cle] ?? blocs.find((b) => b.cle === cle)?.ancre ?? '';
  const dans = cotes === 'dedans' ? `dedans:${vers}` : actuelle(vers).startsWith('dedans:') && actuelle(vers);
  if (dans && boucle(de, dans.slice(7), actuelle)) {
    message('Un panneau ne peut pas être placé dans lui-même.', true);
    return;
  }
  changerBloc((r) => {
    const ancres = (r.ancres ??= {});
    const ancreDe = actuelle;
    const aCote = cotes === 'gauche' || cotes === 'droite';
    if (!dans && !source.liste && (aCote || ancreDe(vers))) {
      if (boucle(de, vers, ancreDe)) ancres[vers] = ancreDe(de);
      ancres[de] = `${cotes}:${vers}`;
      return;
    }
    if (dans) ancres[de] = dans;
    else if (ancreDe(de)) ancres[de] = '';
    const nom = (cle) => cle.split('/').pop();
    const ordre = blocs.filter((b) => parent(b.cle) === parent(de) && b.cle !== de).map((b) => nom(b.cle));
    const rang = cotes === 'dedans' ? ordre.length
      : ordre.indexOf(nom(vers)) + (cotes === 'dessous' || cotes === 'droite' ? 1 : 0);
    ordre.splice(rang, 0, nom(de));
    (r.ordre ??= {})[parent(de)] = ordre;
  });
}

// Bord le plus proche du pointeur ; au milieu d'un panneau, l'élément entre dedans.
function bord(noeud, event, boite) {
  const r = noeud.getBoundingClientRect();
  const x = (event.clientX - r.left) / r.width;
  const y = (event.clientY - r.top) / r.height;
  if (boite && x > 0.12 && x < 0.88 && y > 0.2 && y < 0.8) return 'dedans';
  return [['gauche', x], ['droite', 1 - x], ['dessus', y], ['dessous', 1 - y]].sort((a, b) => a[1] - b[1])[0][0];
}

let glisse;
const sansMarque = () => {
  for (const n of document.querySelectorAll('.survol, [data-bord]')) {
    n.classList.remove('survol');
    delete n.dataset.bord;
  }
};

function glissable(noeud, cle) {
  noeud.draggable = true;
  noeud.addEventListener('dragstart', (event) => {
    event.stopPropagation();
    glisse = cle;
    event.dataTransfer.setData('text/plain', cle);
    event.dataTransfer.effectAllowed = 'move';
  });
  noeud.addEventListener('dragend', () => {
    glisse = undefined;
    sansMarque();
  });
}

function depot(noeud, accepte, marquer, lacher) {
  noeud.addEventListener('dragover', (event) => {
    if (!glisse || !accepte(glisse)) return;
    event.preventDefault();
    event.stopPropagation();
    sansMarque();
    marquer(event);
  });
  noeud.addEventListener('dragleave', (event) => {
    if (!noeud.contains(event.relatedTarget)) sansMarque();
  });
  noeud.addEventListener('drop', (event) => {
    if (!glisse || !accepte(glisse)) return;
    event.preventDefault();
    event.stopPropagation();
    lacher(glisse.split(':').slice(1).join(':'), event);
    sansMarque();
  });
}

const survol = (noeud) => () => noeud.classList.add('survol');
const deEntete = (cle) => cle.startsWith('entete:');

function puce(item) {
  const masquer = el('button', { type: 'button', textContent: item.visible ? '×' : '+', title: item.visible ? 'Masquer' : 'Afficher' });
  masquer.addEventListener('click', () => changerEntete(() => { item.visible = !item.visible; }));
  const noeud = el('div', { className: 'puce' }, el('span', { textContent: nomEntete(item.id) }), masquer);
  noeud.dataset.id = item.id;
  const boite = estBoite(item.id);
  if (boite) {
    const membres = entete.elements.filter((e) => e.ancre === `dedans:${item.id}`).flatMap(groupe);
    noeud.classList.add('boite-puce');
    noeud.append(el('div', { className: `contenu ${item.sens === 'colonne' ? 'colonne' : ''}` },
      ...(membres.length ? membres : [el('small', { textContent: 'Déposez des éléments ici' })])));
  }
  noeud.classList.toggle('choisi', choix === `entete:${item.id}`);
  noeud.addEventListener('click', (event) => {
    event.stopPropagation();
    if (event.target.closest('button')) return;
    choisir(`entete:${item.id}`);
    envoyer({ cle: choix });
  });
  glissable(noeud, `entete:${item.id}`);
  if (item.visible) {
    depot(noeud, (cle) => deEntete(cle) && cle !== `entete:${item.id}`,
      (event) => { noeud.dataset.bord = bord(noeud, event, boite); },
      (id, event) => deplacerEntete(id, { cible: item.id, cote: bord(noeud, event, boite) }));
  }
  return noeud;
}

function groupe(item) {
  const [avant, apres, haut, bas] = Object.keys(COTES)
    .map((c) => entete.elements.filter((e) => e.ancre === `${c}:${item.id}`).flatMap(groupe));
  const soi = item.visible ? [puce(item)] : [];
  if (!(avant.length || apres.length || haut.length || bas.length)) return soi;
  const rangee = el('div', { className: 'groupe-rang' }, ...avant, ...soi, ...apres);
  return [el('div', { className: 'groupe' }, ...haut, rangee, ...bas)];
}

function afficherPlateau() {
  const libres = entete.elements.filter((e) => !e.ancre);
  $('plateau').replaceChildren(...[1, 2, 3].flatMap((numero) => Object.entries(POSITIONS).map(([position, nom]) => {
    const contenu = libres.filter((e) => e.ligne === numero && e.position === position).flatMap(groupe);
    const zone = el('div', { className: 'case' }, el('small', { textContent: `${nom} ${numero}` }), ...contenu);
    depot(zone, deEntete, survol(zone), (id) => deplacerEntete(id, { ligne: numero, position }));
    return zone;
  })));
  $('reserve').replaceChildren(el('small', { textContent: 'Masqués : déposez ici' }),
    ...entete.elements.filter((e) => !e.visible).map(puce));
}

// Les images de bannière, lourdes, restent hors de l'historique : « images » n'en garde que le numéro.
const bannieres = [''];
let nomsBannieres = [''];

function nommerBanniere() {
  const nom = 'banniere' in images ? nomsBannieres[images.banniere] : modele.banniere;
  $('banniere_nom').textContent = nom || 'aucune image';
  $('banniere_retirer').hidden = !nom;
}

function choisirBanniere() {
  const fichier = $('banniere').files[0];
  $('banniere').value = '';
  if (!fichier) return;
  if (fichier.size > 2_000_000) {
    message('Image de plus de 2 Mo : réduisez-la avant de l’ajouter.', true);
    return;
  }
  const lecteur = new FileReader();
  lecteur.addEventListener('load', () => {
    images.banniere = bannieres.push(lecteur.result) - 1;
    nomsBannieres[images.banniere] = fichier.name;
    nommerBanniere();
    planifier();
  });
  lecteur.readAsDataURL(fichier);
}

function etat() {
  const champs = Object.fromEntries([...form.querySelectorAll('[name]')].map((c) => [c.name, c.value]));
  return JSON.stringify({ champs, entete, disposition, modifications, images, blocs: editeur.etat(),
    serveur: reglagesServeur.etat(), boutique: reglagesBoutique.etat() });
}

let historique = [];
let curseur = -1;

function boutonsHistorique() {
  $('annuler').disabled = curseur <= 0;
  $('refaire').disabled = curseur >= historique.length - 1;
}

function memoriser() {
  const actuel = etat();
  if (actuel === historique[curseur]) return;
  historique = [...historique.slice(0, curseur + 1), actuel].slice(-100);
  curseur = historique.length - 1;
  boutonsHistorique();
}

function revenir(pas) {
  clearTimeout(attente);
  memoriser();
  if (!historique[curseur + pas]) return;
  curseur += pas;
  const ancien = JSON.parse(historique[curseur]);
  ({ entete, disposition, modifications, images } = ancien);
  form.elements.categories.value = ancien.champs.categories;
  categories();
  listerThemes(ancien.champs.modele_theme);
  for (const [nom, valeur] of Object.entries(ancien.champs)) form.elements[nom].value = valeur;
  editeur.restaurer(ancien.blocs);
  reglagesServeur.restaurer(ancien.serveur);
  reglagesBoutique.restaurer(ancien.boutique);
  afficherEntete();
  afficherTextes();
  nommerBanniere();
  boutonsHistorique();
  actualiser(false);
}

const normal = (texte) => texte.replace(/\s+/g, ' ').trim();
const decoder = (texte) => new DOMParser().parseFromString(texte, 'text/html').body.textContent;

// Reporte un texte modifié dans l'aperçu sur l'entrée correspondante de l'onglet « Textes ».
function changerTexte(ancien, nouveau) {
  if (normal(ancien) === normal(nouveau) || !nouveau.trim()) {
    planifier();
    return;
  }
  for (const chemin of [pageAffichee(), 'public/layout.js']) {
    const trouve = (modele.textes[chemin] || [])
      .find(({ cle, valeur }) => normal(decoder(modifications[chemin]?.[cle] ?? valeur)) === normal(ancien));
    if (trouve) {
      const [debut, fin] = [trouve.valeur.match(/^\s*/)[0], trouve.valeur.match(/\s*$/)[0]];
      (modifications[chemin] ??= {})[trouve.cle] = debut + normal(nouveau) + fin;
      $('page').value = chemin;
      afficherTextes();
      planifier();
      return;
    }
  }
  const { nom, enseigne } = form.elements;
  if (normal(ancien) === normal(enseigne.value || nom.value)) {
    enseigne.value = normal(nouveau);
    planifier();
    return;
  }
  message('Ce texte vient du catalogue ou des réglages : modifiez-le dans le panneau.', true);
  afficherPage();
}

// Dispositions d'en-tête prêtes à l'emploi : « élément:ligne:position », « - » pour masqué.
const PRESETS = {
  classique: ['Classique', 'haut', 'visible', ['marque:1:gauche', 'recherche:1:centre', 'compte:1:droite', 'panier:1:droite', 'menu:2:centre']],
  centre: ['Logo au centre', 'haut', 'visible', ['recherche:1:gauche', 'marque:1:centre', 'compte:1:droite', 'panier:1:droite', 'menu:2:centre']],
  ligne: ['Une seule ligne', 'haut', 'visible', ['marque:1:gauche', 'menu:1:centre', 'compte:1:droite', 'panier:1:droite', '-recherche:1:droite']],
  bouton: ['Menu en bouton ☰', 'haut', 'bouton', ['menu:1:gauche', 'marque:1:centre', 'compte:1:droite', 'panier:1:droite', '-recherche:1:droite']],
  gauche: ['Menu à gauche', 'gauche', 'visible', ['marque:1:gauche', 'recherche:1:gauche', 'menu:2:gauche', 'compte:3:gauche', 'panier:3:gauche']],
  droite: ['Menu à droite', 'droite', 'visible', ['marque:1:gauche', 'recherche:1:gauche', 'menu:2:gauche', 'compte:3:gauche', 'panier:3:gauche']],
};
const elementsPreset = (preset) => PRESETS[preset][3].map((texte) => {
  const [id, numero, position] = texte.replace('-', '').split(':');
  return { id, ligne: Number(numero), position, visible: !texte.startsWith('-') };
});

function presetActif(preset) {
  const [, position, menu] = PRESETS[preset];
  const resume = (elements) => JSON.stringify(elements.filter((e) => e.visible)
    .map((e) => `${e.id}:${e.ligne}:${e.position}:${e.ancre || ''}`));
  return entete.position === position && entete.menu === menu && resume(entete.elements) === resume(elementsPreset(preset));
}

function croquis(preset) {
  const [, position, menu] = PRESETS[preset];
  const cote = position !== 'haut';
  const zone = el('div', { className: `croquis ${cote ? `cote-${position}` : ''}` });
  const tete = el('div', { className: 'tete' });
  for (const e of elementsPreset(preset).filter((x) => x.visible)) {
    const barre = el('i', { className: `${e.id} ${e.id === 'menu' && menu === 'bouton' ? 'burger' : ''}` });
    if (!cote) Object.assign(barre.style, { gridRow: e.ligne, gridColumn: { gauche: 1, centre: 2, droite: 3 }[e.position] });
    if (!cote && e.id === 'panier') barre.style.justifySelf = 'end';
    if (!cote && e.id === 'compte') barre.style.marginRight = '14px';
    tete.append(barre);
  }
  zone.append(tete, el('div', { className: 'corps' }));
  return zone;
}

function afficherPresets() {
  $('presets').replaceChildren(...Object.entries(PRESETS).map(([cle, [nom, position, menu]]) => {
    const carte = el('button', { type: 'button', className: 'preset' }, croquis(cle), el('span', { textContent: nom }));
    carte.setAttribute('aria-pressed', String(presetActif(cle)));
    carte.addEventListener('click', () => changerEntete(() => {
      Object.assign(entete, { position, menu, elements: elementsPreset(cle) });
      choix = '';
    }));
    return carte;
  }));
}

function afficherEntete() {
  afficherPresets();
  afficherPlateau();
  $('e_position').value = entete.position;
  $('e_menu').value = entete.menu;
  $('e_largeur').value = entete.largeur;
  $('e_largeur').disabled = entete.position === 'haut';
  $('e_fixe').checked = entete.fixe;
  $('e_fixe').disabled = entete.position !== 'haut';

  const tous = entete.elements;
  // Échange les places (ligne et position) et le rang dans la liste.
  const echanger = (a, b) => () => changerEntete(() => {
    const i = tous.indexOf(a);
    const j = tous.indexOf(b);
    [tous[i], tous[j]] = [b, a];
    [a.ligne, a.position, b.ligne, b.position] = [b.ligne, b.position, a.ligne, a.position];
  });
  // Ordre affiché : celui de la page (ligne, puis gauche, centre, droite), chaque élément ancré sous sa cible.
  const rang = (e) => e.ligne * 10 + Object.keys(POSITIONS).indexOf(e.position);
  const ancreDe = (id) => tous.find((e) => e.id === id)?.ancre || '';
  const suivre = (e, niveau) => [{ item: e, niveau }, ...Object.keys(PLACEMENTS)
    .flatMap((cote) => tous.filter((x) => x.ancre === `${cote}:${e.id}`).flatMap((x) => suivre(x, niveau + 1)))];
  const tries = tous.filter((e) => !e.ancre).sort((a, b) => rang(a) - rang(b)).flatMap((e) => suivre(e, 0));
  $('elements_entete').replaceChildren(...tries.map(({ item, niveau }) => {
    // Un élément libre échange avec son voisin visible ; un élément ancré, avec ceux de la même ancre.
    const memes = tries.map((t) => t.item)
      .filter((e) => (e === item || e.visible) && (item.ancre ? e.ancre === item.ancre : !e.ancre));
    const i = memes.indexOf(item);
    const voisin = (autre) => item.visible && autre && echanger(item, autre);
    const nom = el('td', {}, nomEntete(item.id), ancrage(item.ancre || '',
      tous.filter((e) => !boucle(item.id, e.id, ancreDe)).map((e) => [e.id, nomEntete(e.id)]),
      (x) => changerEntete(() => {
        if (x) item.ancre = x;
        else delete item.ancre;
      })));
    nom.style.paddingLeft = `${6 + 14 * niveau}px`;
    const choixRang = liste({ 1: '1', 2: '2', 3: '3' }, item.ligne, (x) => changerEntete(() => { item.ligne = Number(x); }));
    const choixPlace = liste(POSITIONS, item.position, (x) => changerEntete(() => { item.position = x; }));
    choixRang.disabled = choixPlace.disabled = Boolean(item.ancre);
    return ligne(`entete:${item.id}`, !item.visible, nom,
      el('td', {}, choixRang),
      el('td', {}, choixPlace),
      fleches(voisin(memes[i - 1]), voisin(memes[i + 1])),
      el('td', {}, caseACocher(item.visible, (x) => changerEntete(() => { item.visible = x; }))));
  }));

  $('liens').replaceChildren(...Object.entries(LIENS).map(([cle, nom]) => el('label', {},
    caseACocher(!entete.liens_masques.includes(cle), (visible) => changerEntete(() => {
      entete.liens_masques = Object.keys(LIENS).filter((k) => (k === cle ? !visible : entete.liens_masques.includes(k)));
    })), nom)));
  afficherFiches();
}

const envoyer = (message) => $('cadre').contentWindow.postMessage(message, location.origin);

const pageAffichee = () => `public/${$('vue').value.split('?')[0] || 'index.html'}`;
const reglages = () => (disposition[pageAffichee()] ??= {});
const parent = (cle) => cle.split('/').slice(0, -1).join('/');

function changerBloc(action) {
  action(reglages());
  planifier();
}

const freresDe = (bloc) => blocs.filter((b) => parent(b.cle) === parent(bloc.cle));
const boiteDe = (bloc) => (bloc.ancre.startsWith('dedans:') ? bloc.ancre : '');
const voisinBloc = (bloc, pas) => {
  const visibles = freresDe(bloc).filter((b) => b.visible && boiteDe(b) === boiteDe(bloc));
  return visibles[visibles.indexOf(bloc) + pas];
};

function echangerBlocs(bloc, autre) {
  changerBloc((r) => {
    const freres = freresDe(bloc);
    const ordre = freres.map((b) => b.cle.split('/').pop());
    const a = freres.indexOf(bloc);
    const b = freres.indexOf(autre);
    [ordre[a], ordre[b]] = [ordre[b], ordre[a]];
    (r.ordre ??= {})[parent(bloc.cle)] = ordre;
  });
}

function aligner(bloc, valeur) {
  changerBloc((r) => {
    const alignement = (r.alignement ??= {});
    if (valeur) alignement[bloc.cle] = valeur;
    else delete alignement[bloc.cle];
  });
}

function montrerBloc(bloc, visible) {
  changerBloc((r) => {
    const masques = new Set(r.masques ?? blocs.filter((b) => b.masque).map((b) => b.cle));
    if (visible) masques.delete(bloc.cle);
    else masques.add(bloc.cle);
    r.masques = [...masques];
  });
}

// Les grandes parties de la page, présentées simplement ; le détail reste dans « Avancé ».
function afficherSections() {
  const sections = blocs.filter((b) => b.visible && !b.cle.includes('/') && !boiteDe(b));
  $('sections').replaceChildren(...sections.map((bloc, i) => {
    const bouton = (textContent, title, action, actif = false) => {
      const b = el('button', { type: 'button', textContent, title, disabled: !action });
      if (actif) b.setAttribute('aria-pressed', 'true');
      b.addEventListener('click', (event) => {
        event.stopPropagation();
        action();
      });
      return b;
    };
    const echange = (pas) => sections[i + pas] && (() => echangerBlocs(bloc, sections[i + pas]));
    const carte = el('div', { className: `section-carte ${bloc.masque ? 'masque' : ''} ${bloc.cle === choix ? 'choisi' : ''}` },
      el('div', { className: 'titre' }, el('strong', { textContent: bloc.section }), el('small', { textContent: bloc.texte })),
      el('div', { className: 'actions' }, bouton('▲', 'Monter', echange(-1)), bouton('▼', 'Descendre', echange(1)),
        ...[['gauche', '⇤'], ['centre', '↔'], ['droite', '⇥']].map(([cote, signe]) => bouton(signe, `Aligner : ${cote}`,
          () => aligner(bloc, bloc.alignement === cote ? '' : cote), bloc.alignement === cote)),
        bouton(bloc.masque ? 'Afficher' : 'Masquer', 'Afficher ou masquer', () => montrerBloc(bloc, bloc.masque))));
    carte.addEventListener('click', () => {
      choisir(bloc.cle);
      envoyer({ cle: bloc.cle });
    });
    return carte;
  }));
}

function outil(cle, action) {
  if (cle.startsWith('entete:')) {
    const item = element(cle.slice(7));
    if (!item) return;
    const places = Object.keys(POSITIONS);
    const racine = (e) => (e?.ancre ? racine(element(e.ancre.split(':')[1])) : e);
    const { ligne: numero, position } = racine(item) || item;
    const pas = { gauche: -1, droite: 1, monter: -1, descendre: 1 }[action];
    choix = cle;
    if (action === 'dissocier') supprimerBoite(item);
    else if (action === 'visible') deplacerEntete(item.id, { masquer: item.visible });
    else if (action === 'gauche' || action === 'droite') {
      deplacerEntete(item.id, { ligne: numero, position: places[Math.min(2, Math.max(0, places.indexOf(position) + pas))] });
    } else deplacerEntete(item.id, { ligne: Math.min(3, Math.max(1, numero + pas)), position });
    return;
  }
  const bloc = blocs.find((b) => b.cle === cle);
  if (!bloc) return;
  choix = cle;
  if (action === 'dissocier') supprimerBoiteBloc(cle);
  else if (action === 'visible') montrerBloc(bloc, bloc.masque);
  else if (action === 'monter' || action === 'descendre') {
    const autre = voisinBloc(bloc, action === 'monter' ? -1 : 1);
    if (autre) echangerBlocs(bloc, autre);
  } else aligner(bloc, bloc.alignement === action ? '' : action);
}

function ligneBloc(bloc, ...cellules) {
  const tr = ligne(bloc.cle, bloc.masque, ...cellules);
  glissable(tr, `bloc:${bloc.cle}`);
  const moitie = (event) => (event.clientY < tr.getBoundingClientRect().top + tr.offsetHeight / 2 ? 'dessus' : 'dessous');
  depot(tr, (cle) => cle.startsWith('bloc:') && parent(cle.slice(5)) === parent(bloc.cle),
    (event) => { tr.dataset.bord = moitie(event); },
    (cle, event) => deplacerBloc(cle, bloc.cle, moitie(event)));
  return tr;
}

function afficherBlocs() {
  afficherSections();
  $('blocs').replaceChildren(...blocs.filter((b) => b.visible).map((bloc) => {
    const freres = freresDe(bloc);
    const visibles = freres.filter((b) => b.visible);
    const echanger = (autre) => autre && (() => echangerBlocs(bloc, autre));
    const nom = el('td', {}, bloc.nom, el('small', { textContent: bloc.texte }));
    if (!bloc.liste) {
      const ancreDe = (cle) => freres.find((b) => b.cle === cle)?.ancre || '';
      nom.append(ancrage(bloc.ancre, visibles.filter((b) => !boucle(bloc.cle, b.cle, ancreDe))
        .map((b) => [b.cle, `${b.nom} ${b.texte.slice(0, 18)}`]), (valeur) => changerBloc((r) => {
        (r.ancres ??= {})[bloc.cle] = valeur;
      })));
    }
    nom.style.paddingLeft = `${6 + 14 * (bloc.cle.split('/').length - 1)}px`;
    return ligneBloc(bloc, nom,
      el('td', {}, liste({ '': 'Thème', ...POSITIONS }, bloc.alignement, (valeur) => aligner(bloc, valeur))),
      fleches(echanger(voisinBloc(bloc, -1)), echanger(voisinBloc(bloc, 1))),
      el('td', {}, caseACocher(!bloc.masque, (visible) => montrerBloc(bloc, visible))));
  }));
  afficherFiches();
}

function onglet(nom) {
  const panneaux = [...form.querySelectorAll('[data-panneau]')];
  rubrique = panneaux.some((s) => s.dataset.panneau === nom) ? nom : 'theme';
  nom = rubrique;
  // « mise » (retouches fines) fait partie de la rubrique Pages.
  for (const b of $('onglets').children) {
    b.setAttribute('aria-selected', String(b.dataset.onglet === (nom === 'mise' ? 'blocs' : nom)));
  }
  for (const s of panneaux) s.hidden = s.dataset.panneau !== nom;
  form.scrollTop = 0;
  localStorage.setItem('onglet', nom);
  assistant.etat(nom);
  assistant.noter(nom);
  if (MODES_EDITEUR.includes(nom)) {
    choix = '';
    envoyer({ cle: '' });
  }
  editeur.onglet(nom);
}

const MODES_EDITEUR = ['blocs', 'animations', 'styles'];

// La liste « Page affichée » suit les pages ajoutées ; « aller » ouvre l'une d'elles.
function pagesChangees(aller) {
  const vue = $('vue');
  const actuelle = aller ?? vue.value;
  for (const o of vue.querySelectorAll('[data-perso]')) o.remove();
  for (const p of editeur.pagesAjoutees()) {
    const option = el('option', { value: `${p.slug}.html`, textContent: p.titre });
    option.dataset.perso = '';
    vue.querySelector(`option[value="${p.slug}.html"]`)?.remove();
    vue.append(option);
  }
  vue.value = [...vue.options].some((o) => o.value === actuelle) ? actuelle : '';
  if (aller !== undefined) {
    defilement = 0;
    editeur.pageChangee();
  }
}

let defilement = 0;
addEventListener('message', ({ origin, source, data }) => {
  if (origin !== location.origin || source !== $('cadre').contentWindow) return;
  if (editeur.recevoir(data)) return;
  if (data.type === 'blocs') {
    blocs = data.blocs;
    afficherBlocs();
  } else if (data.type === 'defile') {
    defilement = data.y;
  } else if (data.type === 'outil') {
    outil(data.cle, data.action);
  } else if (data.type === 'grouper') {
    grouper(data.cles, data.sens);
  } else if (data.type === 'bloc') {
    deplacerBloc(data.de, data.vers, data.cote);
  } else if (data.type === 'entete') {
    deplacerEntete(data.de, data);
  } else if (data.type === 'zone') {
    const racine = (e) => (e?.ancre ? racine(element(e.ancre.split(':')[1])) : e);
    const suivante = Math.min(3, 1 + Math.max(0, ...entete.elements.filter((e) => e.visible).map((e) => e.ligne)));
    deplacerEntete(data.de, { ligne: racine(element(data.comme))?.ligne ?? suivante, position: data.position });
  } else if (data.type === 'texte') {
    changerTexte(data.ancien, data.nouveau);
  } else if (data.type === 'repere' && texteActif) {
    texteActif.note.textContent = data.trouve ? texteActif.nature
      : `${texteActif.nature} · non visible sur cette page (onglet du navigateur, message ou élément masqué)`;
  } else if (data.type === 'historique') {
    revenir(data.pas);
  } else if (data.type === 'choix') {
    choisir(data.cle);
    document.querySelector('tr.choisi')?.scrollIntoView({ block: 'nearest' });
  }
});

function largeur(px) {
  const limite = Math.min(Math.max(px, 300), innerWidth - 420);
  document.querySelector('main').style.setProperty('--panneau', `${limite}px`);
  localStorage.setItem('panneau', limite);
}

function poignee() {
  const barre = $('poignee');
  barre.addEventListener('pointerdown', (event) => {
    barre.setPointerCapture(event.pointerId);
    barre.classList.add('actif');
    document.body.classList.add('redimensionne');
  });
  barre.addEventListener('pointermove', (event) => {
    if (barre.hasPointerCapture(event.pointerId)) largeur(event.clientX);
  });
  barre.addEventListener('lostpointercapture', () => {
    barre.classList.remove('actif');
    document.body.classList.remove('redimensionne');
  });
  barre.addEventListener('keydown', (event) => {
    const pas = { ArrowLeft: -30, ArrowRight: 30 }[event.key];
    if (pas) largeur($('panneau').offsetWidth + pas);
  });
  const memorisee = Number(localStorage.getItem('panneau'));
  if (memorisee) largeur(memorisee);
}

function afficherTextes() {
  const chemin = $('page').value;
  $('textes').replaceChildren(...(modele.textes[chemin] || []).map(({ cle, valeur, nature }) => {
    const champ = el('textarea', { rows: valeur.length > 45 ? 3 : 1, value: modifications[chemin]?.[cle] ?? valeur });
    const note = el('small', { textContent: nature });
    champ.addEventListener('focus', () => {
      texteActif = { champ, note, nature };
      reperer();
    });
    champ.addEventListener('blur', () => {
      note.textContent = nature;
      texteActif = null;
      envoyer({ surligner: '' });
    });
    champ.addEventListener('input', () => {
      modifications[chemin] ??= {};
      if (champ.value === valeur) delete modifications[chemin][cle];
      else modifications[chemin][cle] = champ.value;
      champ.classList.toggle('modifie', champ.value !== valeur);
      planifier();
    });
    return el('tr', {}, el('td', {}, note, champ));
  }));
}

let texteActif;
// Encadre dans l'aperçu le texte du champ en cours de saisie.
const reperer = () => texteActif && envoyer({ surligner: normal(decoder(texteActif.champ.value)) });

const titrePage = (chemin) => ({
  'public/layout.js': 'Menus, en-tête et pied de page', 'src/mail.js': 'E-mails envoyés aux clients',
}[chemin] || chemin.slice(7));

async function charger(nom, recu, fiche) {
  modele = recu || await api(`/api/modele?nom=${encodeURIComponent(nom)}`);
  modifications = structuredClone(fiche?.textes || {});
  images = {};
  const desBlocs = {};
  for (const [fichier, contenu] of Object.entries(fiche?.images || {})) {
    if (fichier === 'banniere') {
      images.banniere = contenu ? bannieres.push(contenu) - 1 : 0;
      if (contenu) nomsBannieres[images.banniere] = 'image du projet';
    } else if (/^(logo|art-[a-z-]+)\.svg$/.test(fichier)) images[fichier] = contenu;
    else desBlocs[fichier] = contenu;
  }
  editeur.ajouterImages(desBlocs);
  const { site, theme } = modele;
  themes = modele.themes;
  disposition = structuredClone(site.mise_en_page || {});
  entete = modele.entete;
  choix = '';
  historique = [];
  curseur = -1;
  listerThemes(site.modele_theme || 'classique');
  editeur.charger(site, modele.schema);
  reglagesServeur.charger(modele, fiche?.variables);
  reglagesBoutique.charger(site, modele.boutique);
  afficherEntete();
  const valeurs = {
    ...site, ...site.catalogue, ...theme, editeur: site.editeur.nom, ville: site.editeur.ville,
    ...Object.fromEntries(MENTIONS.map((k) => [`legal_${k}`, site.editeur[k] || ''])),
    ip_locale: site.serveur.ip_locale, autres_sites: site.serveur.autres_sites || '',
    selecteur_dkim: site.serveur.selecteur_dkim || '', modele_theme: site.modele_theme || 'classique',
    animations: modele.animations,
    pub_editeur: site.publicite?.editeur || '',
    ...Object.fromEntries(['bandeau', 'lien', 'pastille'].map((k) => [`promo_${k}`, site.promo?.[k] || ''])),
    ...Object.fromEntries(['index', 'catalogue', 'produit']
      .map((p) => [`pub_${p}`, (site.publicite?.emplacements?.includes(p) ?? true) ? 'oui' : 'non'])),
    categories: lignes(site.catalogue.categories), finitions: lignes(site.catalogue.finitions),
  };
  for (const champ of form.querySelectorAll('[name]')) champ.value = valeurs[champ.name] ?? '';
  categories();
  form.elements.categorie_guide.value = site.catalogue.categorie_guide || '';
  $('banniere').value = '';
  nommerBanniere();
  $('page').replaceChildren(...Object.keys(modele.textes)
    .map((chemin) => el('option', { value: chemin, textContent: titrePage(chemin) })));
  afficherTextes();
  assistant.etat(rubrique);
  await actualiser();
}

// Ouvre un modèle depuis l'accueil, avec au besoin un autre thème et des valeurs de départ.
async function partirDe(nom, theme, remplir) {
  clearTimeout(attente);
  $('modeles').value = nom;
  await charger(nom);
  if (!theme) return;
  appliquerTheme(theme);
  remplir();
  clearTimeout(attente);
  await actualiser();
  assistant.etat(rubrique);
}

async function liste_modeles(choisi) {
  const { modeles } = await api('/api/modeles');
  $('modeles').replaceChildren(...modeles.map((nom) => el('option', { value: nom, textContent: nom })));
  $('modeles').value = choisi && modeles.includes(choisi) ? choisi : modeles[0];
  await charger($('modeles').value);
}

const bouton = (id, action) => $(id).addEventListener('click', async () => {
  $(id).disabled = true;
  try {
    await action();
  } catch (err) {
    message(err.message, true);
  }
  $(id).disabled = false;
});

$('couleurs').append(...Object.entries(COULEURS)
  .map(([name, libelle]) => {
    const champ = el('label', {}, el('input', { type: 'color', name }), libelle);
    // En mode simple, seules les trois couleurs principales sont proposées.
    if (!['accent', 'fond', 'texte'].includes(name)) champ.dataset.avance = '';
    return champ;
  }));
form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('input', (event) => {
  if (event.target.type === 'file' || event.target.id === 'page' || !event.target.name) return;
  if (event.target.name === 'categories') categories();
  planifier();
});
$('banniere').addEventListener('change', choisirBanniere);
$('banniere_retirer').addEventListener('click', () => {
  images.banniere = 0;
  nommerBanniere();
  planifier();
});
for (const [id, cle] of [['e_position', 'position'], ['e_menu', 'menu'], ['e_largeur', 'largeur']]) {
  $(id).addEventListener('input', () => changerEntete(() => { entete[cle] = $(id).value; }));
}
$('e_fixe').addEventListener('input', () => changerEntete(() => { entete.fixe = $('e_fixe').checked; }));
$('retablir_entete').addEventListener('click', () => changerEntete(() => {
  entete = structuredClone(themes[form.elements.modele_theme.value].entete);
}));
for (const b of $('onglets').children) b.addEventListener('click', () => onglet(b.dataset.onglet));
$('page').addEventListener('change', () => {
  afficherTextes();
  if (!$('page').value.startsWith('public/')) return;
  const page = $('page').value.slice(7);
  if (!page.endsWith('.html')) return;
  const valeur = page === 'index.html' ? '' : page;
  const connue = [...$('vue').options].find((o) => o.value.split('?')[0] === valeur);
  if (!connue) $('vue').append(el('option', { value: valeur, textContent: page }));
  $('vue').value = connue ? connue.value : valeur;
  defilement = 0;
  afficherPage();
});
$('modeles').addEventListener('change', () => charger($('modeles').value).catch((err) => message(err.message, true)));
$('vue').addEventListener('change', () => {
  defilement = 0;
  editeur.pageChangee();
  afficherPage();
});
$('cadre').addEventListener('load', () => {
  envoyer({ cle: editeur.estActif() ? '' : choix, y: defilement });
  editeur.cadreCharge();
  setTimeout(reperer, 250);
});
$('annuler').addEventListener('click', () => revenir(-1));
$('refaire').addEventListener('click', () => revenir(1));
addEventListener('keydown', (event) => {
  // Dans un champ de saisie, le navigateur garde sa propre annulation.
  if (!(event.ctrlKey || event.metaKey) || event.target.matches('textarea, input:not([type=checkbox])')) return;
  const pas = { z: event.shiftKey ? 1 : -1, y: 1 }[event.key.toLowerCase()];
  if (!pas) return;
  event.preventDefault();
  revenir(pas);
});
$('rejouer').addEventListener('click', afficherPage);
$('retablir').addEventListener('click', () => {
  delete disposition[pageAffichee()];
  planifier();
});
$('ouvrir').addEventListener('click', () => $('fichier_projet').click());
$('fichier_projet').addEventListener('change', async () => {
  const [fichier] = $('fichier_projet').files;
  if (!fichier) return;
  try {
    await reprendre(JSON.parse(await fichier.text()));
    $('accueil').hidden = true;
    onglet(rubrique);
  } catch (err) {
    $('accueil').hidden = true;
    message(err instanceof SyntaxError ? 'Ce fichier n’est pas un projet Noulya Studio.' : err.message, true);
  }
  $('fichier_projet').value = '';
});
$('mobile').addEventListener('click', () => $('cadre').classList.add('mobile'));
$('ordinateur').addEventListener('click', () => $('cadre').classList.remove('mobile'));
bouton('previsualiser', previsualiser);
bouton('telecharger', telecharger);
document.body.classList.toggle('pub-apercu', new URLSearchParams(location.search).has('pub'));

// Choix gardé 6 mois. Tout futur script publicitaire ou de mesure doit vérifier consenti().
const CONSENTEMENT = 'studio-consentement';
function choixCookies() {
  try {
    const choix = JSON.parse(localStorage.getItem(CONSENTEMENT));
    return Date.now() - choix.at < 182 * 24 * 3600 * 1000 ? choix : null;
  } catch {
    return null;
  }
}
export const consenti = () => choixCookies()?.accepte === true;
for (const choix of document.querySelectorAll('[data-consent]')) {
  choix.addEventListener('click', () => {
    localStorage.setItem(CONSENTEMENT, JSON.stringify({ accepte: choix.dataset.consent === 'oui', at: Date.now() }));
    $('consentement').hidden = true;
  });
}
$('voir_cookies').addEventListener('click', () => { $('consentement').hidden = false; });
$('consent_savoir').addEventListener('click', () => $('voir_conditions').click());
$('consentement').hidden = !!choixCookies();

editeur = creerEditeur({
  form, planifier, envoyer, pageAffichee, rafraichir: afficherPage, categoriesChangees: categories, pagesChangees,
});
reglagesServeur = creerServeur({ planifier });
reglagesBoutique = creerBoutique({
  planifier,
  aller: (nom, page) => {
    onglet(nom);
    if (!page) return;
    $('page').value = page;
    $('page').dispatchEvent(new Event('change'));
  },
});
assistant = creerAssistant({
  form, categories, partirDe, onglet, points,
  themes: () => themes, vignette: vignetteTheme,
  modeles: () => api('/api/modeles'),
  telecharger: () => telecharger().catch((err) => message(err.message, true)),
  travailGarde,
  reprendre: (fiche) => reprendre(fiche).catch((err) => message(err.message, true)),
});
bouton('telecharger_ici', telecharger);
bouton('previsualiser_ici', previsualiser);
bouton('voir_code', voirCode);
$('vers_details').addEventListener('click', () => onglet('mise'));
$('vers_blocs').addEventListener('click', () => onglet('blocs'));
depot($('reserve'), deEntete, survol($('reserve')), (id) => deplacerEntete(id, { masquer: true }));
$('ajouter_boite').addEventListener('click', ajouterBoite);
$('ajouter_boite_bloc').addEventListener('click', ajouterBoiteBloc);
poignee();
onglet('theme');
liste_modeles().then(assistant.demarrer).catch((err) => {
  $('accueil').hidden = true;
  message(err.message, true);
});

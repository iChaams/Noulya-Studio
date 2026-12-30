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
  ['serveur', 'ip_locale', (v) => v === '192.168.1.10', 'L’adresse locale de votre serveur'],
  ['catalogue', 'matiere', (v) => v === 'Matière à préciser', 'La matière des produits'],
];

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
    const rubriques = [...$('onglets').children].map((b) => b.dataset.onglet);
    const rang = rubriques.indexOf(actif === 'mise' ? 'blocs' : actif);
    for (const [id, pas, signe] of [['precedent', -1, '← '], ['suivant', 1, ' →']]) {
      const voisin = $('onglets').children[rang + pas];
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
      .filter(([, t]) => !famille || t.categorie === famille)
      .map(([cle, t]) => {
        const carte = vignette(cle, t);
        carte.addEventListener('click', () => formulaire(cle));
        return carte;
      }));
  }

  function etape(nom) {
    for (const s of $('accueil').querySelectorAll('[data-etape]')) s.hidden = s.dataset.etape !== nom;
  }

  function formulaire(cle) {
    choisi = cle;
    $('accueil_choisi').textContent = `Thème « ${themes()[cle].nom} »`;
    etape('infos');
    $('a_nom').focus();
  }

  async function ouvrir() {
    const existants = (await modeles()).filter((nom) => nom !== 'base');
    $('accueil_modeles').replaceChildren(...existants.map((nom) => {
      const b = el('button', { type: 'button', textContent: nom });
      b.addEventListener('click', async () => {
        await partirDe(nom);
        fermer();
        onglet('theme');
      });
      return b;
    }));
    const fiche = travailGarde();
    const reprises = [];
    if (fiche) {
      const b = el('button', { type: 'button', textContent: `Reprendre « ${fiche.site.nom} »`, className: 'principal' });
      b.addEventListener('click', async () => {
        fermer();
        await reprendre(fiche);
        onglet('theme');
      });
      reprises.push(b);
    }
    const fichier = el('button', { type: 'button', textContent: 'Ouvrir un fichier projet…' });
    fichier.addEventListener('click', () => $('fichier_projet').click());
    $('accueil_reprise').replaceChildren(...reprises, fichier);
    galerie();
    etape('themes');
    $('accueil').hidden = false;
  }

  const fermer = () => { $('accueil').hidden = true; };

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
    fermer();
    $('a_form').reset();
    onglet(direct ? 'generer' : 'identite');
    if (direct) await telecharger();
  }

  $('a_domaine').pattern = DOMAINE;
  $('a_retour').addEventListener('click', () => etape('themes'));
  $('a_form').addEventListener('submit', (event) => {
    event.preventDefault();
    creer(event.submitter?.id === 'a_generer');
  });
  $('accueil_fermer').addEventListener('click', fermer);
  $('nouveau').addEventListener('click', ouvrir);

  return { ouvrir, etat };
}

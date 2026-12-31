// Rubrique « Boutique » : pays livrés, modes de livraison, fonctions et e-mails.

const $ = (id) => document.getElementById(id);
const el = (balise, props = {}, ...enfants) => {
  const noeud = Object.assign(document.createElement(balise), props);
  noeud.append(...enfants);
  return noeud;
};
const COULEUR_MAILS = '#4f46e5';

export function creerBoutique({ planifier, aller }) {
  let schema = { pays: {}, pays_defaut: [], fonctions: {}, zones: {}, modes_defaut: [] };
  let reglages = {};

  const modes = () => reglages.livraison ?? schema.modes_defaut;
  const changerModes = (action) => {
    reglages.livraison ??= structuredClone(schema.modes_defaut);
    action(reglages.livraison);
    planifier();
  };

  function ligne(titre, champ) {
    return el('tr', {}, el('th', { textContent: titre }), el('td', {}, champ));
  }

  function coche(libelle, cochee, action, bloque = false) {
    const champ = el('input', { type: 'checkbox', checked: cochee, disabled: bloque });
    champ.addEventListener('input', () => {
      action(champ.checked);
      planifier();
    });
    return el('label', {}, champ, ` ${libelle}`);
  }

  function afficherPays() {
    const retenus = reglages.pays ?? schema.pays_defaut;
    $('b_pays').replaceChildren(...Object.entries(schema.pays).map(([code, nom]) => coche(nom, retenus.includes(code),
      (oui) => {
        const actuels = reglages.pays ?? schema.pays_defaut;
        const suite = Object.keys(schema.pays).filter((c) => (c === code ? oui : actuels.includes(c)));
        if (suite.join() === schema.pays_defaut.join()) delete reglages.pays;
        else reglages.pays = suite;
      }, code === 'FR')));
  }

  // Prix saisis en euros, gardés en centimes.
  function prix(valeur, action, facultatif = false) {
    const champ = el('input', {
      type: 'number', min: 0, step: 0.1, value: valeur === null ? '' : valeur / 100,
      placeholder: facultatif ? 'jamais' : '',
    });
    champ.addEventListener('input', () => {
      if (champ.value === '' && !facultatif) return;
      action(champ.value === '' ? null : Math.round(Number(champ.value) * 100));
    });
    return champ;
  }

  function texte(valeur, maximum, action) {
    const champ = el('input', { type: 'text', value: valeur, maxLength: maximum });
    champ.addEventListener('input', () => action(champ.value));
    return champ;
  }

  function carte(m, i) {
    const poser = (cle) => (valeur) => changerModes((liste) => { liste[i][cle] = valeur; });
    const zone = el('select', {}, ...Object.entries(schema.zones)
      .map(([value, textContent]) => el('option', { value, textContent })));
    zone.value = m.zone;
    zone.addEventListener('input', () => poser('zone')(zone.value));
    const retirer = el('button', { type: 'button', textContent: 'Supprimer', disabled: modes().length < 2 });
    retirer.addEventListener('click', () => {
      changerModes((liste) => liste.splice(i, 1));
      afficherModes();
    });
    return el('fieldset', { className: 'mode' }, el('legend', { textContent: `Mode ${i + 1}` }),
      el('table', { className: 'reglages' },
        ligne('Nom', texte(m.nom, 60, poser('nom'))),
        ligne('Description', texte(m.description, 160, poser('description'))),
        ligne('Prix (€)', prix(m.prix, poser('prix'))),
        ligne('Offerte dès (€)', prix(m.franco, poser('franco'), true)),
        ligne('Destination', zone)),
      coche('En point relais', m.relais, (oui) => changerModes((liste) => { liste[i].relais = oui; })),
      retirer);
  }

  function afficherModes() {
    $('b_modes').replaceChildren(...modes().map(carte));
    $('b_modes_origine').hidden = !reglages.livraison;
  }

  function afficherMails() {
    $('b_couleur').value = reglages.mail_couleur || COULEUR_MAILS;
    $('b_signature').value = reglages.signature || '';
  }

  function afficher() {
    afficherPays();
    afficherModes();
    afficherMails();
    const retirees = reglages.retirees || [];
    $('b_fonctions').replaceChildren(...Object.entries(schema.fonctions).map(([cle, titre]) => coche(titre,
      !retirees.includes(cle), (active) => {
        const suite = Object.keys(schema.fonctions)
          .filter((f) => (f === cle ? !active : (reglages.retirees || []).includes(f)));
        if (suite.length) reglages.retirees = suite;
        else delete reglages.retirees;
      })));
  }

  $('b_modes').addEventListener('input', () => { $('b_modes_origine').hidden = !reglages.livraison; });
  $('b_ajouter_mode').addEventListener('click', () => {
    changerModes((liste) => liste.push(
      { nom: 'Nouveau mode', description: '', prix: 500, franco: null, relais: false, zone: 'fr' }));
    afficherModes();
  });
  $('b_modes_origine').addEventListener('click', () => {
    delete reglages.livraison;
    afficherModes();
    planifier();
  });
  $('b_couleur').addEventListener('input', () => {
    if ($('b_couleur').value === COULEUR_MAILS) delete reglages.mail_couleur;
    else reglages.mail_couleur = $('b_couleur').value;
    planifier();
  });
  $('b_signature').addEventListener('input', () => {
    if ($('b_signature').value.trim()) reglages.signature = $('b_signature').value;
    else delete reglages.signature;
    planifier();
  });
  for (const b of document.querySelectorAll('[data-aller]')) {
    b.addEventListener('click', () => aller(...b.dataset.aller.split(' ')));
  }

  return {
    charger(site, recu) {
      schema = recu;
      reglages = structuredClone(site.boutique || {});
      afficher();
    },
    donnees: () => reglages,
    relais: () => modes().some((m) => m.relais),
    etat: () => JSON.stringify(reglages),
    restaurer(etat) {
      reglages = JSON.parse(etat);
      afficher();
    },
  };
}

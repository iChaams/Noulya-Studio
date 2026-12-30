// Rubrique « Serveur et Docker » : construite à partir du schéma fourni par le serveur du générateur.

const $ = (id) => document.getElementById(id);
const el = (balise, props = {}, ...enfants) => {
  const noeud = Object.assign(document.createElement(balise), props);
  noeud.append(...enfants);
  return noeud;
};

const LISTES = {
  redirections: {
    titre: 'Redirections', ajout: '＋ Ajouter une redirection',
    aide: 'Ancienne adresse vers la nouvelle (redirection définitive).',
    champs: [['de', 'Adresse', '/ancienne-page'], ['vers', 'Vers', '/catalogue.html']],
    requis: ['de', 'vers'], defauts: {},
  },
  services: {
    titre: 'Services supplémentaires', ajout: '＋ Ajouter un conteneur',
    aide: 'Démarrés avec le site. Port « 8081:80 » : 8081 sur le serveur, 80 dans le conteneur ; vide, rien n’est publié.',
    champs: [['nom', 'Nom', 'statistiques'], ['image', 'Image Docker', 'image:version'], ['memoire', 'Mémoire (Mo)', '256'],
      ['port', 'Port', '8081:80'], ['dossier', 'Dossier conservé', '/data']],
    requis: ['nom', 'image'], defauts: { memoire: '256' },
  },
};

export function creerServeur({ planifier }) {
  let schema = { reglages: [], variables: [] };
  let infra = {};
  let listes = { redirections: [], services: [] };
  let saisies = {};
  const ouverts = new Set();

  function champReglage(r) {
    const valeur = infra[r.cle] ?? r.defaut;
    let champ;
    if (r.type === 'choix' || r.type === 'oui_non') {
      const choix = r.type === 'choix' ? r.choix : { true: 'Oui', false: 'Non' };
      champ = el('select', {}, ...Object.entries(choix).map(([value, textContent]) => el('option', { value, textContent })));
    } else {
      champ = el('input', r.type === 'nombre' ? { type: 'number', min: r.min, max: r.max } : { type: 'text' });
    }
    champ.value = String(valeur);
    champ.dataset.reglage = r.cle;
    champ.addEventListener('input', () => {
      let x = champ.value.trim();
      if (r.type === 'oui_non') x = x === 'true';
      if (r.type === 'nombre' && x !== '') x = Number(x);
      if (x === r.defaut || (r.type === 'nombre' && x === '')) delete infra[r.cle];
      else infra[r.cle] = x;
      planifier();
    });
    return ligne(r.titre, r.aide, champ);
  }

  function champVariable(v) {
    const champ = v.choix
      ? el('select', {}, ...Object.entries(v.choix).map(([value, textContent]) => el('option', { value, textContent })))
      : el('input', { type: v.secret ? 'password' : 'text', autocomplete: v.secret ? 'new-password' : 'off' });
    champ.dataset.variable = v.cle;
    champ.value = saisies[v.cle] ?? '';
    champ.addEventListener('input', () => {
      if (champ.value) saisies[v.cle] = champ.value;
      else delete saisies[v.cle];
      planifier();
    });
    return ligne(v.titre, [v.aide, v.cle].filter(Boolean).join(' · '), champ);
  }

  const ligne = (titre, aide, ...champs) => el('tr', {},
    el('th', {}, titre, ...(aide ? [el('br'), el('small', { textContent: aide })] : [])),
    el('td', {}, ...champs));
  const table = (lignes) => el('table', { className: 'reglages' }, ...lignes);

  function volet(cle, titre, ...contenu) {
    const d = el('details', { open: ouverts.has(cle) }, el('summary', { textContent: titre }), ...contenu);
    d.dataset.volet = cle;
    d.addEventListener('toggle', () => (d.open ? ouverts.add(cle) : ouverts.delete(cle)));
    return d;
  }

  function liste(cle) {
    const { ajout, aide, champs, defauts } = LISTES[cle];
    const cartes = listes[cle].map((entree, i) => {
      const supprimer = el('button', { type: 'button', textContent: 'Supprimer' });
      supprimer.addEventListener('click', () => {
        listes[cle].splice(i, 1);
        afficher();
        planifier();
      });
      return el('div', { className: 'fiche' }, table(champs.map(([nom, titre, exemple]) => {
        const champ = el('input', { value: entree[nom] ?? '', placeholder: exemple });
        champ.addEventListener('input', () => {
          entree[nom] = champ.value.trim();
          planifier();
        });
        return ligne(titre, '', champ);
      })), supprimer);
    });
    const ajouter = el('button', { type: 'button', textContent: ajout });
    ajouter.addEventListener('click', () => {
      listes[cle].push({ ...Object.fromEntries(champs.map(([nom]) => [nom, ''])), ...defauts });
      afficher();
      planifier();
    });
    return [el('p', { className: 'aide', textContent: aide }), ...cartes, ajouter];
  }

  const grouper = (elements) => elements.reduce((acc, x) => {
    (acc[x.groupe] ??= []).push(x);
    return acc;
  }, {});

  function afficher() {
    const reglages = Object.entries(grouper(schema.reglages)).map(([groupe, champs]) => {
      const simples = champs.filter((r) => !r.avance).map(champReglage);
      const avances = champs.filter((r) => r.avance);
      return volet(`r:${groupe}`, groupe, ...(simples.length ? [table(simples)] : []),
        ...(avances.length ? [volet(`a:${groupe}`, 'Avancé', table(avances.map(champReglage)))] : []));
    });
    const variables = Object.entries(grouper(schema.variables))
      .map(([groupe, champs]) => volet(`v:${groupe}`, groupe, table(champs.map(champVariable))));
    $('serveur_reglages').replaceChildren(...reglages,
      ...Object.keys(LISTES).map((cle) => volet(`l:${cle}`, LISTES[cle].titre, ...liste(cle))));
    $('serveur_variables').replaceChildren(...variables);
  }

  const completes = (cle) => listes[cle].filter((e) => LISTES[cle].requis.every((nom) => e[nom]));

  return {
    charger(modele, variables = {}) {
      schema = modele.serveur;
      const { redirections = [], services = [], ...reste } = structuredClone(modele.site.infra || {});
      infra = reste;
      listes = { redirections, services };
      saisies = { ...variables };
      afficher();
    },
    donnees() {
      const resultat = { ...infra };
      for (const cle of Object.keys(LISTES)) {
        if (completes(cle).length) resultat[cle] = completes(cle);
      }
      return { infra: resultat, variables: saisies };
    },
    etat: () => structuredClone({ infra, listes, saisies }),
    restaurer(ancien) {
      ({ infra, listes, saisies } = structuredClone(ancien));
      afficher();
    },
    avertir(messages) {
      for (const liste_ of document.querySelectorAll('.alertes')) {
        liste_.replaceChildren(...messages.map((textContent) => el('li', { textContent })));
      }
    },
  };
}

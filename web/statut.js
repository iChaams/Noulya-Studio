// État de la création : ce qui est prêt, ce qui manque et ce qui restera à faire après le téléchargement.

export const CONFIDENTIALITE = 'Noulya Studio ne conserve aucune information fournie pour créer votre site. '
  + 'Tout reste dans votre navigateur et dans le fichier téléchargé ; pour l’aperçu et le zip, vos saisies sont '
  + 'traitées en mémoire sur notre serveur puis aussitôt oubliées. Vos mots de passe et clés secrètes ne quittent '
  + 'jamais votre navigateur.';

// « champ » : nom dans le formulaire ; « variable » : clé du .env.
export function bilan({ valeur, variables, vitrine, relais }) {
  const points = [];
  const point = (niveau, ok, libelle, rubrique, cible, detail = '') => points.push(
    { niveau, ok: Boolean(ok), libelle, rubrique, ...cible, detail },
  );
  const champ = (niveau, rubrique, nom, libelle, ok = (v) => v) => point(niveau, ok(valeur(nom)), libelle, rubrique,
    { champ: nom });
  const env = (cle) => (variables[cle] || '').trim();
  const variable = (niveau, cle, libelle, ok = env(cle), detail = '') => point(niveau, ok, libelle, 'serveur',
    { variable: cle }, detail);

  champ('requis', 'identite', 'domaine', 'Nom de domaine', (v) => v && !v.endsWith('.example'));
  champ('requis', 'identite', 'editeur', 'Nom ou raison sociale', (v) => v && v !== 'Éditeur Exemple');
  champ('requis', 'identite', 'ville', 'Code postal et ville', (v) => v && !v.startsWith('00000'));
  champ('requis', 'identite', 'legal_adresse', 'Adresse');
  champ('requis', 'identite', 'legal_siret', 'SIRET');
  champ('requis', 'identite', 'legal_forme', 'Statut juridique');
  champ('requis', 'identite', 'legal_produits', 'Nature des produits (conditions de vente)');
  champ('requis', 'identite', 'legal_delai', 'Délai de préparation');
  champ('requis', 'identite', 'legal_mediateur', 'Médiateur de la consommation');
  if (Number(valeur('legal_tva_taux').replace(',', '.')) > 0) {
    champ('requis', 'identite', 'legal_tva_numero', 'Numéro de TVA (un taux est saisi)');
  }

  if (!vitrine) {
    variable('requis', 'SMTP_HOST', 'Serveur d’envoi des e-mails (SMTP)');
    variable('requis', 'SMTP_USER', 'Identifiant SMTP');
    variable('requis', 'SMTP_PASS', 'Mot de passe SMTP');
    variable('requis', 'ADMIN_EMAILS', 'Adresse de l’administrateur');
    const cle = env('STRIPE_SECRET_KEY');
    variable('requis', 'STRIPE_SECRET_KEY', 'Clé secrète Stripe réelle (sk_live_)', /^(sk|rk)_live_/.test(cle),
      /_test_/.test(cle) ? 'Clé de test : aucun paiement réel.' : '');
    variable('requis', 'STRIPE_WEBHOOK_SECRET', 'Secret du webhook Stripe');
    if (env('RELAY_DEMO') === 'true') {
      variable('requis', 'RELAY_DEMO', 'Points relais fictifs désactivés', false, 'Réservés aux essais.');
    }
    if (relais) {
      variable('conseil', 'MR_PRIVATE_KEY', 'Contrat Mondial Relay (points relais)',
        env('MR_ENSEIGNE') && env('MR_PRIVATE_KEY'), 'Sans lui, pas de liste des points relais.');
    }
  }

  champ('conseil', 'serveur', 'ip_locale', 'Adresse locale de votre serveur (site de test)',
    (v) => v && v !== '192.168.1.10');
  champ('conseil', 'catalogue', 'matiere', 'Matière des produits', (v) => v !== 'Matière à préciser');
  return points;
}

export const manquants = (points, niveau) => points.filter((p) => !p.ok && (!niveau || p.niveau === niveau));

export function resume(points) {
  const requis = manquants(points, 'requis').length;
  if (requis) return `❌ ${requis} point${requis > 1 ? 's' : ''} obligatoire${requis > 1 ? 's' : ''} à compléter`;
  const conseils = manquants(points).length;
  return `✅ Prête à mettre en ligne${conseils ? ` (${conseils} conseil${conseils > 1 ? 's' : ''})` : ''}`;
}

export const signe = (p) => (p.ok ? '✅' : p.niveau === 'requis' ? '❌' : '⚠️');

export function etapes({ identifiant, domaine, vitrine }) {
  return [
    `Si ce n’est pas fait : tunnel Cloudflare, www.${domaine} → http://localhost:80.`,
    'Envoyer le dossier dans votre dépôt Git, puis le cloner sur le serveur.',
    `Copier le fichier .env dans le clone (Git ne l’envoie pas) : scp .env <serveur>:${identifiant}-site/`,
    'Sur le serveur : ./deploy.sh init (deux fois), puis ./check.sh.',
    'Sauvegarder les clés secrets/data_key hors du serveur.',
    ...(vitrine ? ['Ajouter vos produits sur le site de test, puis les publier.'] : [
      `Stripe : webhook https://www.${domaine}/api/stripe/webhook (checkout.session.completed).`,
      'Créer votre compte administrateur sur le site, puis ajouter vos produits.',
      'Faire un paiement et un remboursement d’essai.',
    ]),
    'Faire relire les mentions légales et les conditions de vente.',
  ];
}

export function fichierStatut(points, projet) {
  const liste = (niveau) => points.filter((p) => p.niveau === niveau)
    .map((p) => `- ${signe(p)} ${p.libelle}${p.detail && !p.ok ? ` — ${p.detail}` : ''}`).join('\n');
  return `# État de la création — ${projet.nom}

${resume(points)}, au ${new Date().toLocaleDateString('fr-FR')}. Ce fichier ne contient aucun secret et ne se met pas à jour si vous modifiez ensuite le .env.

## Obligatoire
${liste('requis')}

## Conseillé
${liste('conseil')}

## Après le téléchargement
${etapes(projet).map((e) => `- [ ] ${e}`).join('\n')}

Détails : DEPLOIEMENT.md. La mise en ligne complète n’a pas été essayée sur tous les serveurs : vérifiez le site avant de vendre.

${CONFIDENTIALITE}
`;
}

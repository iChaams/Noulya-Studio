# HOWTO

- [Première installation](#première-installation)
- [Déployer en staging](#déployer-en-staging)
- [Déployer en production](#déployer-en-production)
- [Vérifier le serveur](#vérifier-le-serveur)
- [Variables d'environnement](#variables-denvironnement)
- [Développer en local](#développer-en-local)
- [Configurer les services](#configurer-les-services)
- [Administrer la boutique](#administrer-la-boutique)
- [Tests](#tests)
- [Sauvegarder et restaurer](#sauvegarder-et-restaurer)
- [Dépannage](#dépannage)

## Première installation
Sur le serveur (une machine Linux). Prérequis : Docker avec Compose, Git, rsync, curl, openssl, l'utilisateur 1000 (membre du groupe `docker`) et, pour le site public, le tunnel Cloudflare (`www.maboutique.example` → `http://127.0.0.1:80`).

Récupérer le code depuis votre dépôt, puis lancer le site :
```sh
git clone <adresse-de-votre-dépôt> maboutique-site
cd maboutique-site
./deploy.sh init
```
La première fois, `init` crée les dossiers, les clés et les fichiers `.env`, puis s'arrête : renseigner les [variables](#variables-denvironnement) (au moins le SMTP en production, `ADMIN_EMAILS` en staging) et relancer `./deploy.sh init`. Il démarre alors le staging et la production. Relancé plus tard, il ne remplace aucune clé, `.env` ni certificat.

**Sauvegardez les deux `secrets/data_key` hors du serveur** (gestionnaire de mots de passe). Perdues, les données et les mots de passe sont irrécupérables. Ne les rangez jamais avec les sauvegardes de la base.

| Dossier | Contenu | Adresse |
| --- | --- | --- |
| le clone `maboutique-site` | Code Git, d'où partent les déploiements (ne rien y modifier sur le serveur). | — |
| `~/maboutique-staging` | Site de test complet, avec administration. | `https://staging.maboutique.example` (réseau local) |
| `~/maboutique-prod` | Site public : boutique complète, ou [vitrine](#mode-vitrine-production) si choisie. | `https://www.maboutique.example` |
| `~/maboutique-catalogue` | En mode vitrine : annonces publiées du staging vers la production. | — |

Sans certificat, `init` en crée un auto-signé pour le staging ; remplacer `~/maboutique-staging/certs/staging.crt` et `staging.key` par un vrai (Let's Encrypt, défi DNS). `init` note l'adresse locale du serveur dans `LAN_IP` (`~/maboutique-staging/.env`) : la corriger si elle change.

## Déployer en staging
Depuis le dossier du clone :
```sh
./deploy.sh staging                      # branche en cours
./deploy.sh staging feature/ma-branche   # une autre branche
```
Récupère le code, lance les tests, puis met à jour le staging. Rien n'est déployé si un test échoue.

## Déployer en production
Après fusion de la pull request dans `master` et vérification sur le staging :
```sh
./deploy.sh prod
```
Déploie toujours `master`, après les tests. La base est migrée au démarrage.

Les autres commandes Docker de ce guide se lancent dans `~/maboutique-prod` (ou `~/maboutique-staging`), avec `-p maboutique-prod` (ou `-p maboutique-staging`) ; en production, ajouter `-f docker-compose.yml -f docker-compose.prod.yml` (`docker-compose.vitrine.yml` en mode vitrine).

## Vérifier le serveur
Après un redémarrage, une mise à jour ou un déploiement, depuis le clone :
```sh
./check.sh
```
Contrôle le système (redémarrage en attente, paquets, services, disque, mémoire), tous les conteneurs, les sites, les certificats et la configuration DNS et e-mail. Ne modifie rien ; code de sortie 1 si une vérification échoue. Autres réglages : `DOMAIN`, `OTHER_SITES` (autres sites du serveur), `DKIM_SELECTOR`.

## Variables d'environnement
Elles se définissent dans le fichier `.env` de `~/maboutique-staging` et de `~/maboutique-prod` (modèle : `.env.example`). Ce fichier contient des secrets : `chmod 600 .env`, jamais dans Git.

Après toute modification, recréer le conteneur (un simple `restart` ne relit pas `.env`), par exemple pour le staging :
```sh
cd ~/maboutique-staging && docker compose -p maboutique-staging up -d api
```

### Site
| Variable | Obligatoire | Défaut | Rôle |
| --- | --- | --- | --- |
| `BASE_URL` | en production | `http://localhost:8080` | Adresse publique, sans `/` final. `https` obligatoire hors `localhost`. Sert aux liens des e-mails, au contrôle CSRF, à OAuth et aux clés d'accès : changer de domaine invalide les clés déjà enregistrées. |
| `WEB_BIND` | non | `127.0.0.1` | Adresse d'écoute du port 8080 de nginx. |
| `ADMIN_EMAILS` | pour administrer | vide | Administrateurs permanents, séparés par des virgules (adresse confirmée). Les autres se [déclarent depuis le site](#administrer-la-boutique). |
| `CONTACT_EMAIL` | non | premier `ADMIN_EMAILS` | Destinataire du formulaire de contact (`contact@maboutique.example`) et adresse de réponse des réclamations. Les avis de commandes et de réclamations vont aux [administrateurs](#administrer-la-boutique). |
| `ADS_PREVIEW` | non | `false` | `true` affiche les emplacements publicitaires réservés. |
| `MR_ENSEIGNE`, `MR_PRIVATE_KEY` | non | — | Identifiants Mondial Relay (contrat professionnel) : recherche des vrais points relais. |
| `RELAY_DEMO` | non | `false` | Sans ces identifiants, `true` propose des points relais **fictifs** (essais uniquement). Sinon le client saisit son point relais. |
| `PAYS_LIVRES` | non | `FR,BE,LU,NL,ES,PT` | Pays livrés, parmi `FR,BE,LU,NL,ES,PT,DE,IT,AT,IE,PL` (la France reste toujours livrée). Vérifier avec le transporteur et adapter les CGV. |
| `FONCTIONS_RETIREES` | non | vide | `souhaits`, `reclamations`, `suggestions` (suggestions d'adresses), séparés par des virgules. |

### E-mail (SMTP)
Indispensable en production : confirmation d'inscription, codes de connexion, commandes, contact.

| Variable | Obligatoire | Défaut | Rôle |
| --- | --- | --- | --- |
| `SMTP_HOST` | en production | vide | Serveur SMTP. Vide hors production : les e-mails s'affichent dans la console. |
| `SMTP_PORT` | non | `587` | `587` (STARTTLS) ou `465` (TLS). Le chiffrement est toujours exigé. |
| `SMTP_USER` | selon le fournisseur | vide | Identifiant. |
| `SMTP_PASS` | selon le fournisseur | vide | Mot de passe. L'entourer d'apostrophes s'il contient `$` ou `#`. |
| `MAIL_FROM` | non | `Maboutique <no-reply@maboutique.example>` | Expéditeur, autorisé par le fournisseur (SPF, DKIM). |

### Paiement
| Variable | Obligatoire | Défaut | Rôle |
| --- | --- | --- | --- |
| `STRIPE_SECRET_KEY` | pour vendre | vide | `sk_test_…` pour essayer, `sk_live_…` en production. Vide : la commande est désactivée. |
| `STRIPE_WEBHOOK_SECRET` | en production | vide | `whsec_…` fourni à la création du webhook. |

### Facturation
| Variable | Obligatoire | Défaut | Rôle |
| --- | --- | --- | --- |
| `SELLER_NAME` | pour facturer | vide | Nom ou raison sociale. |
| `SELLER_ADDRESS` | pour facturer | vide | Adresse, lignes séparées par `;`. |
| `SELLER_SIRET` | pour facturer | vide | Numéro SIRET. |
| `SELLER_LEGAL` | selon le statut | vide | « Entrepreneur individuel », forme, capital, RCS… |
| `SELLER_VAT_RATE` | non | `0` | `0` : « TVA non applicable, art. 293 B du CGI ». Sinon le taux (ex. `20`), prix du catalogue TTC. |
| `SELLER_VAT_NUMBER` | si taux > 0 | vide | Numéro de TVA intracommunautaire. |

Facture émise au paiement, avoir au remboursement depuis le site (pas depuis le tableau de bord Stripe). Numéros continus par année (`F-2026-000001`, `A-2026-000001`). PDF joint à l'e-mail, téléchargeable par le client et par l'administrateur (rubrique « Commandes »). Le contenu est figé à l'émission et conservé après suppression du compte. Tant que la configuration est incomplète, rien n'est émis ; les commandes en attente sont facturées au redémarrage suivant. **Faire valider les mentions par un comptable avant de vendre.**

### Connexion externe
Un bouton n'apparaît que si les deux variables du fournisseur sont renseignées.

| Variables | Adresse de redirection à déclarer |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `BASE_URL/api/oauth/google/callback` |
| `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET` | `BASE_URL/api/oauth/facebook/callback` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | `BASE_URL/api/oauth/github/callback` |

### Techniques
Déjà réglées par Docker : ne pas les ajouter à `.env` en temps normal.

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `DATA_KEY_FILE` | `/run/secrets/data_key` (Docker) | Fichier contenant la clé de chiffrement. |
| `DATA_KEY` | vide | La clé elle-même (32 octets en base64), hors Docker uniquement. |
| `DB_PATH` | `./data/maboutique.db` (`/data/maboutique.db` sous Docker) | Base SQLite. |
| `MEDIA_DIR` | dossier `uploads` à côté de la base | Photos des produits. |
| `PORT` | `3000` | Port de l'API. |
| `NODE_ENV` | `production` (Docker) | En production, un SMTP absent est une erreur. |
| `HIBP_CHECK` | activé | `false` désactive le refus des mots de passe divulgués (tests). |

## Mode vitrine (production)
Option (`MODE_PROD=vitrine` dans `deploy.sh`) ; par défaut, la production est la boutique complète.

Catalogue, fiches, « La Maison », contact et pages légales seulement : ni compte, ni panier, ni commande, ni administration. Le catalogue est préparé sur le site de test puis **publié** depuis son administration (« Annonces » → chaque annonce porte son état : « Brouillon » avec le bouton « Publier », « Modifications à publier » avec « Publier », ou « En ligne » sans bouton). « Supprimer » propose de retirer une annonce publiée partout ou seulement de la production, qui reprend le changement en 10 secondes.

| Variable | Où | Rôle |
| --- | --- | --- |
| `BASE_URL` | production | `https://www.maboutique.example`. |
| `CATALOG_PATH` | production | Dossier du serveur contenant le catalogue publié, monté en lecture seule. |
| `PUBLIC_PORT` | production | Facultatif : `80` (tunnel, local uniquement). |
| `PUBLISH_DIR` | test | Dossier (dans le conteneur) où écrire la publication ; monter le même dossier du serveur en écriture. |

Le dossier doit appartenir à l'utilisateur 1000 (`./deploy.sh init` le crée).

La liste blanche publique est dans `nginx/vitrine.conf` et `PUBLIC_ROUTES` (`src/app.js`) : une nouvelle page publique doit y être ajoutée.

### Passer à la boutique complète
Les annonces publiées sont déjà dans la base de production, avec les mêmes numéros ; il reste à recopier les photos, dans `~/maboutique-prod` :
```sh
docker compose -p maboutique-prod -f docker-compose.yml -f docker-compose.vitrine.yml exec api sh -c 'mkdir -p -m 700 /data/uploads && cp /catalogue/media/* /data/uploads/'
```
Passer ensuite `MODE_PROD=boutique` dans `deploy.sh`, retirer `PUBLISH_DIR` du fichier `docker-compose.staging.yml` (dans le dépôt), compléter le `.env` de production (administrateurs, Stripe, vendeur) et redéployer. Le catalogue se gère alors dans l'administration de production.

## Développer en local
Avec Node 22.5 ou plus, sans Docker :
```sh
npm ci
cp .env.example .env
```
Dans `.env` : `BASE_URL=http://localhost:3000` et `DATA_KEY=` suivi du résultat de `openssl rand -base64 32`. Puis `npm run dev`.

L'API seule ne sert pas `public/` : c'est le rôle de nginx. Pour le site complet, utiliser Docker avec `BASE_URL=http://localhost:8080`.

## Configurer les services
### Google
Dans la [console Google Cloud](https://console.cloud.google.com/apis/credentials) : créer un identifiant OAuth « Application Web », déclarer l'adresse de redirection ci-dessus, renseigner l'écran de consentement (accueil, `/confidentialite`, `/conditions`), puis copier l'identifiant et le secret dans `.env`.

### Stripe
1. Copier la clé secrète de test dans `STRIPE_SECRET_KEY` et payer avec la carte `4242 4242 4242 4242`.
2. En production, créer un webhook vers `BASE_URL/api/stripe/webhook`, événement `checkout.session.completed`, et renseigner `STRIPE_WEBHOOK_SECRET`. Vérifier que Cloudflare ne bloque pas ce chemin.
3. Avant de vendre : déclarer l'activité, compléter `public/cgv.html`, renseigner les variables [`SELLER_*`](#facturation) réelles, passer à la clé `sk_live_`.

### Publicité
Des emplacements sont réservés (accueil, catalogue, fiche produit). Aucune publicité n'est chargée : activer AdSense demandera un compte approuvé, un bandeau de consentement certifié, une CSP adaptée sur ces seules pages et la mise à jour de la politique de confidentialité.

### Cookies
Une petite carte en bas à droite permet d'accepter ou de refuser les cookies optionnels ; les cookies obligatoires restent actifs. Le choix est gardé 6 mois dans le navigateur et se modifie avec le lien « Cookies » en pied de page. Rien à configurer. Elle n'est pas certifiée par Google : à l'activation d'AdSense, la remplacer par le message de consentement d'AdSense (« Confidentialité et messages »).

## Espace client
`/profile.html` : tableau de bord, commandes (annulation, nouvelle commande, factures et avoirs PDF, récapitulatif imprimable), réclamations (enregistrées, signalées par e-mail aux administrateurs, traitées par l'administrateur, dont la réponse part au client), liste de souhaits, adresses (livraison et facturation par défaut), informations (dont le changement d'e-mail, confirmé par un lien valable 1 h), sécurité et export des données. Rien à configurer.

Saisie des adresses (commande et « Mes adresses ») : suggestions de rues, ville et code postal remplis l'un par l'autre. En France, elles viennent de la [Géoplateforme](https://data.geopf.fr/geocodage/search/) et de [geo.api.gouv.fr](https://geo.api.gouv.fr) ; ailleurs, seules les rues sont suggérées, par [Photon](https://photon.komoot.io). Sans clé ni réglage ; le serveur doit pouvoir les joindre, sinon la saisie reste libre.

## Administrer la boutique
Ajouter son adresse à `ADMIN_EMAILS` et se connecter : `/profile.html` propose alors les rubriques « Commandes », « Réclamations », « Annonces », « Livraison » et « Administrateurs » (plus « Mes informations » et « Sécurité »), sans les rubriques client.
- L'en-tête du site n'affiche que les catégories ayant au moins une annonce (épuisée comprise) ; le formulaire d'annonce les propose toutes.
- Rubrique « Administrateurs » : un administrateur déclare ou retire une adresse (mot de passe + code, alerte par e-mail). Un compte existant est déconnecté pour repasser par la double authentification. Les adresses de `ADMIN_EMAILS` ne peuvent pas être retirées depuis le site.
- Le rôle s'applique dès que le compte est créé et l'adresse confirmée, sans autre action.
- Un compte administrateur ne peut pas commander (refusé par le serveur ; panier et boutons d'achat masqués). Utiliser un autre compte pour les achats de test.
- Notifications : les nouvelles commandes, annulations et réclamations arrivent à tous les comptes administrateurs existants (à toutes les adresses de `ADMIN_EMAILS` tant qu'aucun n'est créé). Chaque administrateur peut choisir une autre adresse dans « Mes informations » (« E-mail de notification »), confirmée par un lien ; sa connexion ne change pas.
- Tailles au format `50:2, 52:3` (taille:quantité).
- Livreurs (zone France, autres pays ou tous), tarifs, seuil de gratuité, commandes payées et numéros de suivi. Livraison en France métropolitaine, Belgique, Luxembourg, Pays-Bas, Espagne et Portugal (liste dans `src/countries.js`).
- Annulation avant expédition : le client la fait depuis son espace ; le remboursement Stripe, la remise en stock et les e-mails sont automatiques. Si Stripe ne répond pas, la commande reste en cours d'annulation (non expédiable) et le remboursement est relancé.
- Retours et autres remboursements : depuis le tableau de bord Stripe.
- Le stock est réservé 31 minutes pendant un paiement.

## Tests
Avec Node : `npm test`. Avec Docker seulement :
```sh
docker run --rm -v "$PWD":/src:ro node:22-alpine sh -c "cp -r /src/package*.json /src/src /src/test /tmp/ && cd /tmp && npm ci && npm test"
```

## Sauvegarder et restaurer
La base et les photos sont dans le volume de données. Les commandes ci-dessous se lancent dans `~/maboutique-prod` (pour le staging : `~/maboutique-staging`, `-p maboutique-staging`, sans les `-f`). Sauvegarde (quelques secondes d'interruption) :
```sh
cd ~/maboutique-prod
dc="docker compose -p maboutique-prod -f docker-compose.yml -f docker-compose.prod.yml"
mkdir -p ~/sauvegardes
$dc stop api
$dc cp api:/data ~/sauvegardes/maboutique-$(date +%F)
$dc start api
```
Restauration, avec la même clé `secrets/data_key` (**remplace les données actuelles**). Trouver le nom du volume avec `docker volume ls`, puis :
```sh
$dc stop api
docker run --rm -v NOM_DU_VOLUME:/data -v ~/sauvegardes/maboutique-AAAA-MM-JJ:/restore:ro alpine \
  sh -c 'rm -rf /data/* && cp -a /restore/. /data/ && chown -R 1000:1000 /data'
$dc start api
```

## Dépannage
Journaux : `docker compose -p maboutique-staging logs --tail 50 api` (ou `-p maboutique-prod`).

| Symptôme | Piste |
| --- | --- |
| `DATA_KEY absente ou invalide` | Créer `secrets/data_key`, lisible par l'utilisateur 1000. |
| Aucun e-mail, impossible de se connecter | Vérifier les variables SMTP et les indésirables ; chercher `mail error` dans les journaux. |
| `Origine refusée` | `BASE_URL` diffère de l'adresse affichée dans le navigateur. |
| Commande désactivée | `STRIPE_SECRET_KEY` vide, ou conteneur non recréé. |
| Bouton Google absent | Identifiant ou secret manquant. |
| `redirect_uri_mismatch` | Adresse de redirection différente de celle déclarée chez le fournisseur. |
| Modification de `.env` sans effet | `docker compose -p maboutique-staging up -d api` (ou `-p maboutique-prod` avec les deux `-f`). |
| Erreur 502 après une mise à jour | `docker compose -p maboutique-staging restart web` (ou `maboutique-prod`). |
| `deploy.sh` signale des modifications locales | `git status` dans le clone : ne rien modifier sur le serveur. |

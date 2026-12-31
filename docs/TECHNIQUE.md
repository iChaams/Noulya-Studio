# Documentation technique

Présentation pour les utilisateurs : [README.md](../README.md).

Produit, à partir d'un modèle, une boutique complète : code, Docker, staging, production, scripts et guide Cloudflare.

**État :** en ligne ; génération, tests et affichage des sites produits vérifiés. Sur un serveur : `deploy.sh` (installation, test et production), inscription avec 2FA, annonce avec photo, contact et e-mails (faux SMTP). Restent à essayer : paiement Stripe, domaine et Cloudflare, vrai SMTP, Mondial Relay.

## Utilisation
Il faut Python 3 (bibliothèque standard seule). Sous Linux, remplacer `py` par `python3`.

### Interface graphique
```sh
py interface.py    # ou double-clic sur interface.cmd ; Ctrl+C pour arrêter
```
Ouvre http://127.0.0.1:8765. L'accueil propose de **choisir un thème**, puis un formulaire court (nom seul obligatoire) : « Voir et personnaliser » ou « Télécharger sans personnaliser ». On peut aussi y reprendre un site existant (« ＋ Nouveau site » pour y revenir).

Ensuite : panneau de réglages à gauche, aperçu des vraies pages (avec des produits de démonstration) à droite, boutons « Prévisualiser » (aperçu dans un nouvel onglet) et « Télécharger » (zip du site et fichier projet). La largeur du panneau se règle en faisant glisser la séparation (ou avec les flèches du clavier). Le travail est gardé dans le navigateur ; « Ouvrir un projet » reprend un fichier projet. Sans réglage, l'interface n'est accessible que depuis ce poste.

**Mode simple** (par défaut) : Apparence, Ma boutique, Produits, Pages, Textes, Livraison, Télécharger. « Tous les réglages » affiche les douze rubriques et les champs avancés (`data-avance` dans `web/index.html`). Chaque rubrique a une consigne et une indication au-dessus de l'aperçu (`GUIDES` dans `web/assistant.js`) ; « ? Aide » résume le fonctionnement. Un point orange signale un point obligatoire à compléter.

**Publicité du studio.** `web/index.html` réserve des emplacements (`.pub`, `data-pub`), au plus deux par écran : accueil (haut, bas), formulaire de boutique, panneau de l'éditeur et « Télécharger ». Masqués tant qu'AdSense n'est pas branché ; ajouter `?pub` à l'adresse pour les voir. Au branchement : autoriser Google dans la CSP d'`interface.py`, ajouter un consentement certifié et mettre à jour « Vos données » (qui annonce aujourd'hui l'absence de publicité). Sans rapport avec la publicité des boutiques générées.

**Cookies du studio.** Carte « Accepter / Refuser » en bas à droite ; choix gardé 6 mois dans le navigateur (`studio-consentement`), modifiable par « Cookies » en bas de l'accueil. Tout script publicitaire ou de mesure devra vérifier `consenti()` (`web/app.js`).

**État de la création.** `web/statut.js` dresse la liste (obligatoire : domaine, informations légales, et pour la boutique complète SMTP, administrateur, Stripe réel et webhook ; conseillé : Mondial Relay, adresse du serveur, matière). Elle s'affiche dans « Télécharger », dans une fenêtre de confirmation avant chaque téléchargement, et dans `STATUT.md` ajouté au zip par le navigateur (sans secret).

**Précédent et suivant** du navigateur parcourent les écrans (accueil, formulaire, rubriques) via `history.pushState` ; l'aperçu est chargé avec `location.replace` pour ne rien ajouter à l'historique. Les fichiers du studio sont servis sous `/studio/` : sous la même adresse que ceux de la boutique en aperçu (`/style.css`, `/app.js`), le navigateur peut les confondre.

| Rubrique (mode complet) | Réglages |
| --- | --- |
| 1. Apparence | Thème, couleurs, police, animations d'ambiance, bannière, CSS |
| 2. Ma boutique | Nom, domaine, contact, éditeur, logo ; « Avancé » : identifiant, dépôt, serveur |
| 3. Produits | Ajouter, renommer, supprimer les catégories et finitions ; matière, images |
| 4. Pages | La page est une pile de **blocs** : en ajouter (produits, bannière, catégories, texte, image et texte, avantages, questions, avis, galerie, bouton, publicité, espace), dupliquer, glisser, masquer, supprimer ; « Retouches fines » : détails des éléments |
| 5. En-tête et menu | Dispositions prêtes en un clic et liens du menu ; « Avancé » : position de l'en-tête, menu, ligne, ordre et visibilité de chaque élément |
| 6. Style | Apparence de n'importe quel élément cliqué dans l'aperçu |
| 7. Animations | Animer n'importe quel élément cliqué dans l'aperçu |
| 8. Textes | Tous les textes et menus ; l'élément modifié est encadré dans l'aperçu |
| 9. Livraison | Pays livrés, modes de livraison et tarifs de départ, fonctions activables (souhaits, réclamations, suggestions d'adresses), couleur, signature et textes des e-mails, accès aux réglages Stripe et aux pages légales |
| 10. Publicité | Barre d'annonce, pastille promotionnelle, AdSense |
| 11. Serveur et Docker | Adresse du serveur, ports, ressources, images, conteneurs, nginx, sécurité, sauvegardes, redirections, services ajoutés, variables du `.env` |
| 12. Télécharger | Ce qui reste à compléter (liens directs), avertissements, prévisualisation, téléchargement, consultation du code généré (lecture seule, sans le `.env`) |

**Informations légales.** Dans « Ma boutique » : avec l'adresse et le SIRET, les `[À COMPLÉTER]` des pages légales sont remplis (`completer_mentions` dans `generateur.py`) et les variables `SELLER_*` ajoutées au `.env`. Un champ vide laisse son `[À COMPLÉTER]`. Domaine et contact sont repris partout.

**Production.** Boutique complète par défaut ; « Serveur et Docker → Déploiement » permet la vitrine seule.

**Secrets.** Facultatifs et masqués, ils restent dans le navigateur, qui les ajoute au `.env` du zip : ni envoyés au serveur, ni enregistrés, ni gardés dans le fichier projet. À saisir à nouveau après un rechargement.

**Aperçu.** Les pages sont gardées par le navigateur du visiteur et affichées sous `/preview/` (service worker) : chacun a le sien, le serveur ne garde rien. Il faut HTTPS ou `127.0.0.1`, hors navigation privée.

« Annuler » et « Rétablir » en haut.

**Blocs.** Un clic dans l'aperçu ou dans la liste ouvre les réglages. Un bloc « Produits » choisit sa catégorie (créable sur place), son ordre, son nombre d'articles (1 à 48), sa disposition (grille, carrousel, liste), ses colonnes, la taille, la forme et le style des articles. Tout bloc a sa largeur (deux blocs d'une demi-largeur partagent la ligne), son espacement, son fond et son alignement. Glisser un bloc sur le côté d'un autre les place côte à côte ; double-cliquer un texte le modifie. Les éléments propres au site de base (bannière d'origine, formulaires) se déplacent et se masquent. « Revenir à la page d'origine » annule la composition.

**Style.** Cliquer un élément, choisir sa portée (comme pour les animations), puis régler couleurs (texte, fond, bordure), taille du texte, espaces, largeur, arrondi, bordure, opacité, police, graisse, casse, alignement, ombre, et le masquer partout, sur mobile ou sur ordinateur (il reste estompé dans l'aperçu). `↺` revient à la valeur du thème.

**Pages.** « Nouvelle page » crée une page `/<titre>.html` (20 au plus), composée de blocs, avec ou sans lien dans le menu ; elle peut être renommée (l'adresse ne change pas) ou supprimée.

**Animations.** Cliquer un élément (titre, image, article, lien du menu…), choisir sa portée (lui seul, le même dans chaque article voisin, tous ceux de ce type, ses enfants), puis parmi 20 effets : déclenchement (à l'écran, au chargement, au survol, au clic), durée, attente, cascade, répétitions, rythme. « Aucune » fige une animation du thème. Une animation reste attachée à sa place dans la page : après un grand remaniement, la vérifier.

**Détails** (Pages, « Retouches fines »). Cliquer un élément affiche une barre d'outils, le glisser le déplace, le double-clic modifie son texte. Ctrl+clic en sélectionne plusieurs pour les **grouper** dans un panneau ; un panneau se **dissocie**. Un élément peut être ancré à gauche, à droite, au-dessus ou en dessous d'un autre et prendre la largeur ou la hauteur de son contenu ou de son parent.

### Mise en ligne
Avec Docker et un tunnel Cloudflare, sur un seul nom d'hôte :
```sh
git clone https://github.com/iChaams/Noulya-Studio.git
cd Noulya-Studio
cp .env.example .env    # CMS_URL=https://votre-adresse
docker compose up -d --build
```
Dans le tunnel, une seule route : votre adresse → `HTTP` `localhost:8765` (en `HTTPS`, Cloudflare répond 502 ; si `cloudflared` tourne dans un conteneur, le placer sur le même réseau Docker et viser `cms:8765`). `CMS_URL` doit être exactement l'adresse publique, sinon les requêtes sont refusées.

Mise à jour : `git pull` puis `docker compose up -d --build`.

**Service public.** Il n'y a pas de comptes et le serveur ne garde rien. Il se protège lui-même (`protection.py`) :

- par visiteur (adresse `CF-Connecting-IP`) : rafale de 60 points, puis 1 par seconde (téléchargement 10, code 4, projet 3, le reste 1) et 6 demandes à la fois ;
- envois de 16 Mo et 60 s au plus, textes, images et profondeur bornés, 2 générations et 64 connexions simultanées ;
- demandes d'une autre origine et secrets refusés, CSP sur les pages, rien de la saisie dans les journaux ;
- conteneur en lecture seule, sans privilèges, limité en mémoire, processeur et journaux, ouvert sur `127.0.0.1` seulement.

Ces limites ne remplacent pas celles de Cloudflare : ajouter une règle de limitation de débit sur `/api/*`. `CF-Connecting-IP` n'est fiable que si le port n'est joignable que par le tunnel.

### Ligne de commande

```sh
py generateur.py verifier                 # tous les modèles ; base doit redonner le noyau
py generateur.py generer exemple-bougies  # produit sorties/lueur/
```

`--forcer` écrase les fichiers générés puis modifiés à la main.

Chaque site tient dans `sorties/<identifiant>/`, sans `.git` : l'utilisateur crée lui-même son dépôt (commandes dans le `DEPLOIEMENT.md` du site, dont les droits d'exécution de `deploy.sh` et `check.sh`). Le suivi des fichiers reste hors du site (`sorties/.suivi/`).

## Créer un modèle
Partir de `modeles/base/` (neutre) ou d'un exemple du dossier `modeles/`, copier le dossier puis adapter `site.json`. Les pages entières d'un exemple (`fichiers/`) ont un contenu figé : changer le domaine ne les met pas à jour.

Un exemple `modeles/exemple-<nom>/` apparaît sur la page d'accueil, dans la famille de son thème (classique, immersif ou animé). Ajouter son aperçu `web/exemples/<nom>.webp` : une capture carrée de sa page d'accueil (320 × 320), à refaire si l'exemple change.

| Clé | Rôle |
| --- | --- |
| `identifiant`, `depot` | Nom technique et nom du dépôt. Figer l'identifiant après la mise en service (sel de chiffrement) |
| `domaine`, `contact` | Domaine sans `www`, adresse de contact |
| `nom`, `enseigne` | Nom du site ; texte à côté du logo (le nom par défaut) |
| `editeur` | `nom`, `ville` ; facultatifs : `adresse`, `siret`, `forme`, `produits`, `delai`, `mediateur`, `tva_taux`, `tva_numero`, `exclusions`, `directeur`, `hebergeur`, `journaux` |
| `serveur` | `ip_locale`, `autres_sites`, `selecteur_dkim` |
| `infra` | Réglages Docker, nginx et déploiement différents du défaut, `redirections`, `services` (voir `serveur.py`) |
| `boutique` | `pays`, `livraison` (tarifs de départ, prix en centimes), `retirees`, `mail_couleur`, `signature` (voir `boutique.py`) |
| `modele_theme` | Thème de `themes/` (`classique` par défaut) |
| `theme` | Couleurs remplaçant celles du thème : `fond`, `carte`, `texte`, `attenue`, `accent`, `or`, `ligne`, `surface`, `bordure_champ`, `police_titres` |
| `css` | CSS ajouté après celui du thème (sans `@import`, `data:` ni ressource externe) |
| `mise_en_page` | Par page : `ordre`, `alignement`, `masques`, `ancres` (`"bloc": "droite:autre-bloc"`) ; rempli par l'éditeur visuel |
| `entete` | `position` (`haut`, `gauche`, `droite`), `menu` (`visible`, `bouton`, `mobile`), `largeur` de la colonne (`etroite`, `moyenne`, `large`), `fixe` (reste visible au défilement), `elements` (les cinq : `id`, `ligne` 1 à 3, `position`, `visible`, et au besoin `ancre` : `gauche`, `droite`, `dessus` ou `dessous`, suivi de `:` et de la cible), `liens_masques` (`accueil`, `catalogue`, `categories`, `presentation`, `contact`) |
| `animations` | `aucune`, `douces` ou `vives` (celles du thème par défaut) ; coupées si le visiteur réduit les animations |
| `pages` | Par page (`public/index.html`…), liste ordonnée des blocs (`id`, `type` et réglages, voir `blocs.py`) ; rempli par l'onglet « Blocs » |
| `effets` | Par page (`*` : toutes), animations : `cible` (sélecteur), `type`, `declencheur`, `duree`, `delai`, `decalage`, `repetition` (0 : en boucle), `courbe` ; rempli par l'onglet « Animations » |
| `styles` | Par page (`*` : toutes), apparence : `cible` (sélecteur) et réglages (voir `blocs.valider_styles`) ; rempli par l'onglet « Style » |
| `pages_ajoutees` | Pages créées : `slug`, `titre`, `menu` ; leurs blocs vont dans `pages` |
| `publicite` | `editeur` (`pub-` et 16 chiffres) et `emplacements` réservés |
| `promo` | `bandeau` (annonce en haut de page), `lien` (chemin du site), `pastille` (sur la bannière d'accueil) |
| `catalogue` | `categories`, `matiere`, `finitions`, `categorie_guide` |
| `textes` | Par fichier, `"texte d'origine": "nouveau texte"` : tout texte, dont les menus |
| `mots_interdits` | Mots signalés s'ils subsistent dans le site |
| `exclure` | Fichiers du noyau à ne pas inclure |

Images et pages entières : les placer dans `modeles/<nom>/fichiers/`, au même chemin que dans le site (`public/logo.svg`, `public/art-bougies.svg`, `public/index.html`…). Sans image, une initiale est générée. `@@nom@@`, `@@domaine@@`, `@@contact@@`, `@@editeur@@`, `@@ville@@` y sont remplacés.

## Thèmes
| Thème | Disposition |
| --- | --- |
| `classique` | En-tête sur deux lignes |
| `magazine` | Grand titre centré |
| `lateral` | Menu en colonne à gauche |
| `atelier` | Menu en colonne à droite |
| `marche` | Grille dense |
| `galerie` | Deux grandes colonnes de produits |
| `epure` | Logo centré, menu derrière un bouton |
| `nocturne` | Fond sombre, en-tête qui reste visible |
| `comptoir`, `naturel`, `prestige`, `rebelle` | Bannières d'accueil variées |
| `papier`, `marine`, `terracotta`, `minuit` | Filets fins, colonne à droite, arches, noir et blanc |
| `pop`, `galerie`, `bulles`, `vagues`, `confettis`, `lumieres`, `prisme` | Animés |
| `aurore`, `littoral`, `jardin`, `neon`, `dune`, `confiserie`, `sommet`, `abysses`, `cosmos`, `sousbois`, `metropole` | Immersifs : image en arrière-plan qui reste au défilement, animations |

Pour en ajouter un : créer `themes/<nom>/` (minuscules, chiffres, tirets) avec :

- `theme.json` : `nom`, `description`, `couleurs` et, au besoin, `mise_en_page`, `entete` (seules les clés différentes du défaut), `animations`, `banniere` (`haut`, `plein`, `cote`, `dessous`), `immersif` (`true`) et `categorie` (`immersif`, `anime`, `classique` ; un thème `anime` avec `immersif` figure sur l'accueil dans les deux familles) ;
- `theme.css` (facultatif) : disposition des blocs, ajoutée à la feuille de style ;
- `fond.svg` (facultatif) : image de bannière par défaut, remplacée par celle de l'utilisateur.

Vérifier avec `py generateur.py verifier`.

## Documents
| Fichier | Contenu |
| --- | --- |
| [noyau/DEPLOIEMENT.md](../noyau/DEPLOIEMENT.md) | Guide Cloudflare et DNS livré avec chaque site |

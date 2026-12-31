<div align="center">

<img src="web/logo.svg" width="96" alt="Logo Noulya Studio">

# Noulya Studio

**Créez votre boutique en ligne sans écrire de code.**<br>
Choisissez un thème, personnalisez, téléchargez : le site de vente est à vous.

[![Licence MIT](https://img.shields.io/badge/licence-MIT-4f46e5)](LICENSE)
![Python 3](https://img.shields.io/badge/Python-3-4f46e5?logo=python&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-prêt-4f46e5?logo=docker&logoColor=white)
![Statut](https://img.shields.io/badge/statut-en%20développement-fbbf24)

### [👉 Essayer en ligne](https://cms.noulya.fr)

Gratuit, sans compte.

[Comment ça marche](#comment-ça-marche) · [La boutique générée](#ce-que-contient-la-boutique-générée) · [Mise en ligne](#mettre-la-boutique-en-ligne) · [Héberger le studio](#héberger-le-studio-soi-même) · [Documentation](docs/TECHNIQUE.md)

<img src="docs/images/editeur.webp" width="900" alt="L'éditeur : réglages à gauche, aperçu de la boutique à droite">

</div>

## Comment ça marche

1. **Choisissez un thème** parmi 50.
2. **Présentez votre boutique** : nom, contact, catégories de produits.
3. **Personnalisez** en regardant le résultat : couleurs, pages, textes (double-clic), livraison.
4. **Téléchargez** le fichier zip : une fenêtre montre d'abord ce qui est prêt et ce qui reste à faire (aussi dans `STATUT.md`, dans le zip).

Noulya Studio ne conserve aucune information fournie pour créer votre site : tout reste dans votre navigateur et dans le fichier téléchargé.

Le mode simple guide pas à pas. « Tous les réglages » ouvre le reste : style, animations, menu, publicité, serveur.

Votre travail reste dans votre navigateur. Vos mots de passe et clés secrètes ne sont jamais envoyés au serveur.

<div align="center">
<img src="docs/images/accueil.webp" width="900" alt="La page d'accueil du studio">

<img src="docs/images/themes.webp" width="900" alt="Le choix du thème">
</div>

## Ce que contient la boutique générée

- Catalogue, panier, commande et paiement par carte (Stripe)
- Comptes clients, double authentification
- Livraison, factures PDF, remboursements, réclamations
- Espace administrateur pour ajouter vos produits, prix et photos
- Pages légales à compléter, gestion des cookies

## Mettre la boutique en ligne

Cette partie demande quelques connaissances en informatique. Il vous faut :

- un nom de domaine et un compte [Cloudflare](https://www.cloudflare.com/fr-fr/) ;
- un serveur Linux avec Docker ;
- un compte [Stripe](https://stripe.com/fr) et un service d'envoi d'e-mails.

Le fichier `DEPLOIEMENT.md`, dans le zip, explique chaque étape.

**À savoir avant de vendre :** les textes légaux fournis sont des modèles à compléter et à faire relire. Essayez les paiements, les remboursements et les e-mails sur votre site de test. La mise en production automatique ne publie pour l'instant que la vitrine (sans commande).

## Héberger le studio soi-même

```sh
git clone https://github.com/iChaams/Noulya-Studio.git
cd Noulya-Studio
cp .env.example .env    # CMS_URL=https://votre-adresse
docker compose up -d --build
```

Ou sans Docker, avec Python 3 : `python3 interface.py`, puis ouvrez http://127.0.0.1:8765.

Détails (tunnel Cloudflare, sécurité, ligne de commande, création de thèmes) : [docs/TECHNIQUE.md](docs/TECHNIQUE.md).

## Contribuer

Les idées et les signalements de bugs sont bienvenus dans les [issues](https://github.com/iChaams/Noulya-Studio/issues). Pour proposer du code : [guide de contribution](.github/CONTRIBUTING.md).

## Licence

[MIT](LICENSE) : utilisez, modifiez et vendez librement, en conservant la mention de la licence dans les copies de l'outil. Exception : les sites générés sont à vous, sans aucune mention à conserver. Fourni sans garantie. Les bibliothèques utilisées par les sites générés gardent leurs propres licences.

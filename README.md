# <img src="web/logo.svg" width="32" alt=""> Noulya Studio

**Créez votre boutique en ligne sans écrire de code.** Choisissez un thème, donnez un nom, personnalisez, téléchargez : vous obtenez un site de vente complet, à héberger chez vous.

👉 **Essayer : https://cms.noulya.fr** (gratuit, sans compte)

> 🚧 Projet en cours de développement : des bugs sont possibles.

## Comment ça marche

1. **Choisissez un thème** parmi plus de 30.
2. **Présentez votre boutique** : nom, contact, catégories de produits.
3. **Personnalisez** en regardant le résultat : couleurs, pages, textes (double-clic), livraison.
4. **Téléchargez** le fichier zip.

Le mode simple guide pas à pas. « Tous les réglages » ouvre le reste : style, animations, menu, publicité, serveur.

Votre travail reste dans votre navigateur. Vos mots de passe et clés secrètes ne sont jamais envoyés au serveur.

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

## Héberger le générateur soi-même

```sh
git clone https://github.com/iChaams/shop-creator.git
cd shop-creator
cp .env.example .env    # CMS_URL=https://votre-adresse
docker compose up -d --build
```

Ou sans Docker, avec Python 3 : `python3 interface.py`, puis ouvrez http://127.0.0.1:8765.

Détails (tunnel Cloudflare, sécurité, ligne de commande, création de thèmes) : [TECHNIQUE.md](TECHNIQUE.md).

## Contribuer

Les idées et les signalements de bugs sont bienvenus dans les [issues](https://github.com/iChaams/shop-creator/issues).

## Licence

[MIT](LICENSE) : utilisez, modifiez et vendez librement, en conservant la mention de la licence dans les copies de l'outil. Exception : les sites générés sont à vous, sans aucune mention à conserver. Fourni sans garantie. Les bibliothèques utilisées par les sites générés gardent leurs propres licences.

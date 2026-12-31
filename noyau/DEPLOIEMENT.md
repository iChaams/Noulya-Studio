# Déploiement de Maboutique

Guide **non encore testé** sur un serveur vierge ; les noms de menus Cloudflare peuvent changer. Détails du site : [HOWTO.md](HOWTO.md).

`./deploy.sh prod` publie la boutique complète (comptes, panier, paiement, administration), sauf si l'option « Vitrine seule » a été choisie à la génération. Le staging est réservé au réseau local.

## 1. Serveur
Linux (Debian ou Ubuntu) avec Docker Compose, Git, rsync, curl, openssl ; utilisateur 1000 dans le groupe `docker`. Aucune redirection de port sur la box, pare-feu IPv6 actif.

## 2. Cloudflare et domaine
1. Créer un compte, ajouter `maboutique.example`.
2. Chez le bureau d'enregistrement, remplacer les serveurs DNS par ceux de Cloudflare ; attendre l'activation.

## 3. Tunnel
1. Zero Trust → Networks → Tunnels → créer un tunnel `cloudflared`.
2. Exécuter sur le serveur la commande d'installation affichée (son jeton est un secret).
3. Ajouter le nom public `www.maboutique.example` → `http://localhost:80` (l'enregistrement DNS est créé par Cloudflare).
4. Ajouter une règle de redirection de `maboutique.example` vers `https://www.maboutique.example`.

## 4. Réglages
- « Always Use HTTPS », TLS minimum 1.2, DNSSEC.
- Désactiver Rocket Loader et l'obfuscation des e-mails (incompatibles avec la CSP).
- Ne pas bloquer ni défier `/api/stripe/webhook`.

## 5. Staging (réseau local)
- DNS : `A staging` → `192.168.1.10`, **DNS uniquement** (nuage gris).
- `init` crée un certificat auto-signé ; un certificat Let's Encrypt (défi DNS) évite l'avertissement.

## 6. E-mail
Ajouter les enregistrements SPF et DKIM donnés par le fournisseur SMTP, puis DMARC.

## 7. Dépôt et installation
Depuis le dossier du projet, sur votre poste :
```sh
git init
git add --all
git update-index --chmod=+x deploy.sh check.sh
git commit -m "Première version"
git remote add origin <votre-dépôt>
git push -u origin HEAD:master
```
Si le dossier contient un `.env` (préparé par le générateur), Git ne l'envoie pas : après le clone, le copier sur le serveur (`scp .env <serveur>:maboutique-site/`), avant `./deploy.sh init`.

Sur le serveur :
```sh
git clone <votre-dépôt> maboutique-site && cd maboutique-site
./deploy.sh init      # crée clés et .env puis s'arrête
# compléter les fichiers .env
./deploy.sh init
./check.sh
```
**Sauvegarder les clés `secrets/data_key` hors du serveur.**

## 8. Services
- E-mail (obligatoire en production) : `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` ; `ADMIN_EMAILS` pour administrer la boutique (créer ensuite un compte avec cette adresse).
- Stripe : compte ouvert avec votre SIRET. Essayer avec la clé de test, créer le webhook `https://www.maboutique.example/api/stripe/webhook` (événement `checkout.session.completed`), renseigner `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET`, puis passer à la clé `sk_live_` et au webhook réel.
- Points relais : identifiants du contrat Mondial Relay dans `MR_ENSEIGNE` et `MR_PRIVATE_KEY` ; sans contrat, désactiver le mode « point relais » dans l'administration (« Livraison »).
- OAuth (option) : retour `https://www.maboutique.example/api/oauth/<fournisseur>/callback`.
- Avant de vendre : relire les mentions légales et les CGV (aucun « À COMPLÉTER » ne doit rester) et les faire valider ; faire un paiement et un remboursement d'essai.

Après une modification de `.env`, dans `~/maboutique-prod` : `docker compose -p maboutique-prod -f docker-compose.yml -f docker-compose.prod.yml up -d api` (`vitrine` à la place de `prod` en mode vitrine).

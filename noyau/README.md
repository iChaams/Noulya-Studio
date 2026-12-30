# Maboutique

Boutique en ligne www.maboutique.example : catalogue, panier, comptes, commande avec livraison et paiement Stripe, factures PDF, espace client et administrateur.

Stack : Node 22, Express, SQLite, nodemailer, `nginx:alpine`.

## Documentation
- [DEPLOIEMENT.md](DEPLOIEMENT.md) : Cloudflare, DNS et première installation.
- [HOWTO.md](HOWTO.md) : variables d'environnement, services, administration, sauvegardes, dépannage.
- [AGENTS.md](AGENTS.md) : règles pour une IA qui reprend le projet.

## Commandes
```sh
./deploy.sh init       # première installation
./deploy.sh staging    # site de test
./deploy.sh prod       # production (vitrine)
./check.sh             # vérifier le serveur
```
**Sauvegarder les clés `secrets/data_key` hors du serveur.**

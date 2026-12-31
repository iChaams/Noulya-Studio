"""Réglages « Serveur et Docker » d'un site et variables de son fichier .env.

Un fichier n'est modifié que si un réglage diffère de sa valeur par défaut.
"""
import json
import math
import re
from pathlib import Path

RACINE = Path(__file__).resolve().parent
SECRETS = RACINE / 'secrets'


class Invalide(Exception):
    pass


def entier(cle, groupe, titre, defaut, mini, maxi, aide='', avance=False):
    return {'cle': cle, 'groupe': groupe, 'titre': titre, 'type': 'nombre', 'defaut': defaut,
            'min': mini, 'max': maxi, 'aide': aide, 'avance': avance}


def texte(cle, groupe, titre, defaut, motif, aide='', avance=False):
    return {'cle': cle, 'groupe': groupe, 'titre': titre, 'type': 'texte', 'defaut': defaut,
            'motif': motif, 'aide': aide, 'avance': avance}


def choix(cle, groupe, titre, defaut, valeurs, aide='', avance=False):
    return {'cle': cle, 'groupe': groupe, 'titre': titre, 'type': 'choix', 'defaut': defaut,
            'choix': valeurs, 'aide': aide, 'avance': avance}


def oui_non(cle, groupe, titre, defaut, aide='', avance=False):
    return {'cle': cle, 'groupe': groupe, 'titre': titre, 'type': 'oui_non', 'defaut': defaut,
            'aide': aide, 'avance': avance}


DOMAINES = r'(https://(\*\.)?[a-z0-9.-]+\.[a-z]{2,}( +|$))*'

REGLAGES = [
    entier('port_prod', 'Ports', 'Port de la production', 80, 1, 65535,
           'Sur le serveur seulement ; la route Cloudflare pointe dessus.'),
    entier('port_test', 'Ports', 'Port local du site de test', 8080, 1, 65535),
    entier('port_https', 'Ports', 'Port HTTPS du test (réseau local)', 443, 1, 65535),
    entier('memoire_api', 'Ressources', 'Mémoire de l’application (Mo)', 768, 256, 32000,
           'Le chiffrement des mots de passe demande au moins 256 Mo.'),
    entier('memoire_web', 'Ressources', 'Mémoire du serveur web (Mo)', 128, 32, 8000),
    texte('processeurs', 'Ressources', 'Limite de processeurs de l’application', '', r'([1-9]\d?(\.\d)?|0\.[1-9])?',
          'Vide : pas de limite. Exemple : 1.5', True),
    entier('processus', 'Ressources', 'Processus maximum par conteneur', 100, 20, 10000, avance=True),
    texte('image_node', 'Images Docker', 'Image de l’application', 'node:22-alpine',
          r'node:(2[2-9]|[3-9]\d)(\.\d+)*-alpine[\d.]*', 'Node 22 minimum, variante alpine.', True),
    texte('image_nginx', 'Images Docker', 'Image du serveur web', 'nginx:alpine',
          r'nginx:([a-z0-9.]+-)?alpine[a-z0-9.-]*', 'Variante alpine. Exemple : nginx:1.27-alpine', True),
    choix('redemarrage', 'Conteneurs', 'Redémarrage automatique', 'unless-stopped',
          {'unless-stopped': 'Sauf arrêt manuel', 'always': 'Toujours', 'on-failure': 'Après une erreur'}, avance=True),
    entier('sante_intervalle', 'Conteneurs', 'Contrôle de santé toutes les (s)', 30, 5, 600, avance=True),
    entier('sante_delai', 'Conteneurs', 'Délai maximal du contrôle (s)', 5, 1, 120, avance=True),
    entier('journaux_taille', 'Conteneurs', 'Taille d’un journal (Mo)', 10, 1, 1000,
           'Une valeur différente s’applique aussi au site de test.', True),
    entier('journaux_fichiers', 'Conteneurs', 'Nombre de journaux gardés', 5, 1, 100, avance=True),
    entier('photo_mo', 'Serveur web', 'Taille maximale d’une photo (Mo)', 2, 1, 20),
    entier('debit', 'Serveur web', 'Requêtes par seconde et par visiteur', 10, 1, 1000, avance=True),
    entier('delai_client', 'Serveur web', 'Attente maximale d’un navigateur (s)', 10, 5, 300, avance=True),
    entier('cache_heures', 'Serveur web', 'Cache des fichiers chez le visiteur (heures)', 0, 0, 8760,
           '0 : vérification à chaque visite (recommandé).', True),
    entier('hsts_jours', 'Sécurité', 'HTTPS imposé au navigateur (jours)', 365, 0, 730, avance=True),
    oui_non('hsts_sous_domaines', 'Sécurité', 'HTTPS imposé aussi aux sous-domaines', True, avance=True),
    texte('domaines_images', 'Sécurité', 'Sites autorisés pour les images', '', DOMAINES,
          'Exemple : https://images.fournisseur.fr (séparés par des espaces).', True),
    texte('domaines_scripts', 'Sécurité', 'Sites autorisés pour les scripts', '', DOMAINES,
          'À éviter : ces sites pourraient agir à la place des visiteurs.', True),
    choix('mode_prod', 'Déploiement', 'Site en production', 'boutique',
          {'boutique': 'Boutique complète (vente en ligne)', 'vitrine': 'Vitrine seule (sans compte ni commande)'}),
    texte('branche_prod', 'Déploiement', 'Branche Git de la production', 'master', r'(?!.*\.\.)[A-Za-z0-9][\w./-]{0,60}'),
    oui_non('tests_avant', 'Déploiement', 'Lancer les tests avant de déployer', True),
    oui_non('sauvegardes', 'Déploiement', 'Script de sauvegarde des données', False,
            'Ajoute sauvegarde.sh et le guide pour le lancer chaque nuit.'),
    entier('sauvegardes_jours', 'Déploiement', 'Sauvegardes gardées (jours)', 14, 1, 3650, avance=True),
    oui_non('integration', 'Déploiement', 'Tests automatiques sur GitHub', False, avance=True),
    entier('certificat_jours', 'Déploiement', 'Durée du certificat de test (jours)', 365, 30, 825, avance=True),
]

PAR_CLE = {r['cle']: r for r in REGLAGES}
CHEMIN_WEB = r'/[A-Za-z0-9_./-]{1,100}'
SERVICE = {'nom': r'[a-z][a-z0-9-]{1,30}', 'image': r'[a-z0-9][a-z0-9._/-]{0,100}(:[\w][\w.-]{0,100})?',
           'memoire': r'[1-9]\d{1,4}', 'port': r'([1-9]\d{0,4}(:[1-9]\d{0,4})?)?',
           'dossier': r'(/[A-Za-z0-9_./-]{1,100})?'}


def reglages(site):
    """Toutes les valeurs : celles du site, complétées par les valeurs par défaut."""
    propre = site.get('infra', {})
    if not isinstance(propre, dict) or set(propre) - set(PAR_CLE) - {'redirections', 'services'}:
        raise Invalide('infra : réglage inconnu.')
    resultat = {}
    for cle, r in PAR_CLE.items():
        x = propre.get(cle, r['defaut'])
        titre = f'Serveur et Docker, « {r["titre"]} »'
        if r['type'] == 'nombre':
            if not isinstance(x, int) or isinstance(x, bool) or not r['min'] <= x <= r['max']:
                raise Invalide(f'{titre} : nombre entier de {r["min"]} à {r["max"]}.')
        elif r['type'] == 'oui_non':
            if not isinstance(x, bool):
                raise Invalide(f'{titre} : oui ou non.')
        elif r['type'] == 'choix':
            if x not in r['choix']:
                raise Invalide(f'{titre} : valeur inconnue.')
        elif not isinstance(x, str) or not re.fullmatch(r['motif'], x.strip()):
            raise Invalide(f'{titre} : valeur invalide ({x!r}).')
        else:
            x = x.strip()
        resultat[cle] = x
    if resultat['port_prod'] == resultat['port_test']:
        raise Invalide('La production et le site de test ne peuvent pas partager le même port.')
    resultat['redirections'] = redirections(propre.get('redirections', []))
    resultat['services'] = services(propre.get('services', []), resultat)
    return resultat


def redirections(liste):
    if not isinstance(liste, list) or len(liste) > 100:
        raise Invalide('Redirections : liste de 100 entrées au plus.')
    vues = set()
    for x in liste:
        if not isinstance(x, dict) or set(x) != {'de', 'vers'}:
            raise Invalide('Redirections : « de » et « vers » attendus.')
        de, vers = str(x['de']), str(x['vers'])
        if (not re.fullmatch(CHEMIN_WEB, de) or de.startswith(('//', '/api/')) or de in vues
                or not re.fullmatch(rf'(?!//){CHEMIN_WEB}|/|https://[A-Za-z0-9._/?=&%#-]{{1,200}}', vers) or de == vers):
            raise Invalide(f'Redirection invalide : {de!r} vers {vers!r}.')
        vues.add(de)
    return liste


def services(liste, r):
    if not isinstance(liste, list) or len(liste) > 10:
        raise Invalide('Services : 10 au plus.')
    noms, ports = {'api', 'web'}, {r['port_prod'], r['port_test'], r['port_https']}
    for s in liste:
        if not isinstance(s, dict) or set(s) != set(SERVICE):
            raise Invalide('Services : nom, image, mémoire, port et dossier attendus.')
        for cle, motif in SERVICE.items():
            if not re.fullmatch(motif, str(s[cle])):
                raise Invalide(f'Service « {s["nom"]} » : {cle} invalide ({s[cle]!r}).')
        if s['nom'] in noms:
            raise Invalide(f'Service « {s["nom"]} » : nom déjà pris.')
        noms.add(s['nom'])
        if s['port']:
            hote, _, cible = s['port'].partition(':')
            if int(hote) in ports or int(hote) > 65535 or int(cible or hote) > 65535:
                raise Invalide(f'Service « {s["nom"]} » : port {s["port"]} déjà pris ou invalide.')
            ports.add(int(hote))
    return liste


def bloc_service(s, r):
    lignes = [f'  {s["nom"]}:', f'    image: {s["image"]}', f'    restart: {r["redemarrage"]}']
    reseaux = 'backend'
    if s['port']:
        hote, _, cible = s['port'].partition(':')
        lignes += ['    ports:', f'      - "127.0.0.1:{hote}:{cible or hote}"']
        reseaux = 'backend, frontend'
    if s['dossier']:
        lignes += ['    volumes:', f'      - {s["nom"]}-data:{s["dossier"]}']
    lignes += [f'    networks: [{reseaux}]', '    security_opt: ["no-new-privileges:true"]',
               f'    mem_limit: {s["memoire"]}m', f'    pids_limit: {r["processus"]}']
    return '\n'.join(lignes) + '\n'


def remplacements(chemin, contenu, r, v):
    """Paires ancien → nouveau à appliquer à un fichier du noyau."""
    def change(*cles):
        return any(r[c] != PAR_CLE[c]['defaut'] for c in cles)

    table = {}

    def si(cles, ancien, nouveau):
        if change(*cles.split()):
            table[ancien] = nouveau

    test = f'https://staging.{v["domaine"]}'
    test_port = test if r['port_https'] == 443 else f'{test}:{r["port_https"]}'
    if chemin == 'docker-compose.yml':
        si('port_test', ':8080:80"', f':{r["port_test"]}:80"')
        si('image_nginx', 'image: nginx:alpine', f'image: {r["image_nginx"]}')
        processeurs = f'\n    cpus: "{r["processeurs"]}"' if r['processeurs'] else ''
        si('memoire_api processeurs', 'mem_limit: 768m', f'mem_limit: {r["memoire_api"]}m{processeurs}')
        si('memoire_web', 'mem_limit: 128m', f'mem_limit: {r["memoire_web"]}m')
        si('processus', 'pids_limit: 100', f'pids_limit: {r["processus"]}')
        journaux = (f'\n    logging: {{ driver: json-file, options: {{ max-size: {r["journaux_taille"]}m, '
                    f'max-file: "{r["journaux_fichiers"]}" }} }}'
                    if change('journaux_taille', 'journaux_fichiers') else '')
        si('redemarrage journaux_taille journaux_fichiers', 'restart: unless-stopped',
           f'restart: {r["redemarrage"]}{journaux}')
        si('sante_intervalle', 'interval: 30s', f'interval: {r["sante_intervalle"]}s')
        si('sante_delai', 'timeout: 5s', f'timeout: {r["sante_delai"]}s')
        if r['services']:
            blocs = '\n'.join(bloc_service(s, r) for s in r['services'])
            table['\nnetworks:\n  backend:'] = f'\n{blocs}\nnetworks:\n  backend:'
            volumes = ''.join(f'\n  {s["nom"]}-data:' for s in r['services'] if s['dossier'])
            if volumes:
                table['\nvolumes:\n  dbdata:'] = f'\nvolumes:\n  dbdata:{volumes}'
    elif chemin in ('docker-compose.prod.yml', 'docker-compose.vitrine.yml'):
        si('port_prod', '${PUBLIC_PORT:-80}:80', f'${{PUBLIC_PORT:-{r["port_prod"]}}}:80')
        si('journaux_taille journaux_fichiers', 'max-size: 10m, max-file: "5"',
           f'max-size: {r["journaux_taille"]}m, max-file: "{r["journaux_fichiers"]}"')
    elif chemin == 'docker-compose.staging.yml':
        si('port_https', ':443:8443', f':{r["port_https"]}:8443')
        si('mode_prod', 'PUBLISH_DIR: ""', 'PUBLISH_DIR: /publish')
    elif chemin == 'Dockerfile':
        si('image_node', 'FROM node:22-alpine', f'FROM {r["image_node"]}')
    elif chemin == 'src/shop.js':
        si('photo_mo', 'MAX_IMAGE_BYTES = 2 * 1024 * 1024', f'MAX_IMAGE_BYTES = {r["photo_mo"]} * 1024 * 1024')
        si('photo_mo', "express.json({ limit: '3mb' })", f"express.json({{ limit: '{corps(r)}mb' }})")
        si('photo_mo', '2 Mo maximum', f'{r["photo_mo"]} Mo maximum')
    elif chemin == 'deploy.sh':
        si('image_node', 'node:22-alpine sh -c', f'{r["image_node"]} sh -c')
        si('port_test', 'start "$STAGING" 8080 ', f'start "$STAGING" {r["port_test"]} ')
        si('port_prod', 'start "$PROD" 80 ', f'start "$PROD" {r["port_prod"]} ')
        si('port_https', test, test_port)
        si('branche_prod', 'local branch=master', f'local branch={r["branche_prod"]}')
        si('tests_avant', '      run_tests\n', '')
        si('mode_prod', 'MODE_PROD=boutique', f'MODE_PROD={r["mode_prod"]}')
        si('certificat_jours', '-days 365', f'-days {r["certificat_jours"]}')
    elif chemin == 'check.sh':
        si('port_prod', '"http://127.0.0.1:80/"', f'"http://127.0.0.1:{r["port_prod"]}/"')
        si('port_test', '"http://127.0.0.1:8080/"', f'"http://127.0.0.1:{r["port_test"]}/"')
        si('port_https', ':443:${lan_ip', f':{r["port_https"]}:${{lan_ip')
        si('port_https', '"https://staging.$DOMAIN/"', f'"https://staging.$DOMAIN:{r["port_https"]}/"')
    elif chemin in ('nginx/default.conf', 'nginx/staging.conf', 'nginx/vitrine.conf'):
        vitrine = chemin == 'nginx/vitrine.conf'
        si('debit', 'rate=10r/s', f'rate={r["debit"]}r/s')
        si('delai_client', 'client_body_timeout 10s;', f'client_body_timeout {r["delai_client"]}s;')
        si('delai_client', 'client_header_timeout 10s;', f'client_header_timeout {r["delai_client"]}s;')
        if not vitrine:
            si('photo_mo', 'client_max_body_size 3m;', f'client_max_body_size {corps(r)}m;')
        si('cache_heures', 'default "no-cache";',
           f'default "public, max-age={r["cache_heures"] * 3600}";' if r['cache_heures'] else 'default "no-cache";')
        sous = '; includeSubDomains' if r['hsts_sous_domaines'] else ''
        si('hsts_jours hsts_sous_domaines', 'max-age=31536000; includeSubDomains',
           f'max-age={r["hsts_jours"] * 86400}{sous}')
        si('domaines_images', "img-src 'self'", f"img-src 'self' {r['domaines_images']}")
        si('domaines_scripts', "script-src 'self'", f"script-src 'self' {r['domaines_scripts']}")
        if r['redirections']:
            lignes = ''.join(f'    location = {x["de"]} {{\n        return 301 {x["vers"]};\n    }}\n\n'
                             for x in r['redirections'])
            repere = '    location = / {' if vitrine else '    location ~ /\\. {'
            table[repere] = lignes + repere
    return table


def corps(r):
    """Une photo est envoyée en base64 : la requête pèse un tiers de plus."""
    return math.ceil(r['photo_mo'] * 4 / 3)


def appliquer(chemin, contenu, r, v):
    table = remplacements(chemin, contenu, r, v)
    if chemin == 'DEPLOIEMENT.md':
        return guide(contenu, r, v)
    if not table:
        return contenu
    absents = [a for a in table if a not in contenu]
    if absents:
        raise Invalide(f'{chemin} : repère introuvable pour un réglage du serveur : {absents[0].strip()[:80]}')
    motif = '|'.join(map(re.escape, sorted(table, key=len, reverse=True)))
    return re.sub(motif, lambda m: table[m[0]], contenu)


def guide(contenu, r, v):
    contenu = contenu.replace('http://localhost:80`', f'http://localhost:{r["port_prod"]}`')
    contenu = contenu.replace('HEAD:master', f'HEAD:{r["branche_prod"]}')
    sections = []
    if r['port_https'] != 443:
        sections.append(f'## Site de test\nAdresse : `https://staging.{v["domaine"]}:{r["port_https"]}`.')
    if r['services']:
        lignes = '\n'.join(f'- `{s["nom"]}` ({s["image"]})'
                           + (f' : `127.0.0.1:{s["port"].split(":")[0]}` sur le serveur' if s['port'] else '')
                           for s in r['services'])
        sections.append(f'## Services supplémentaires\nDémarrés avec le site (test et production) :\n{lignes}')
    if r['sauvegardes']:
        sections.append(
            '## Sauvegardes\n`./sauvegarde.sh` copie les bases, les photos et le catalogue publié dans '
            f'`~/{v["identifiant"]}-sauvegardes`, pendant {r["sauvegardes_jours"]} jours. Chaque nuit à 3 h '
            f'(`crontab -e`) :\n```\n0 3 * * * cd ~/{v["depot"]} && bash sauvegarde.sh\n```\n'
            'Copier ce dossier **et** les fichiers `secrets/data_key` hors du serveur : sans la clé, une base est '
            'illisible. Restauration non testée : l’essayer avant d’en avoir besoin.')
    if sections:
        contenu = contenu.rstrip('\n') + '\n\n' + '\n\n'.join(sections) + '\n'
    return contenu


INTEGRATION = """name: Tests
on: [push, pull_request]
permissions:
  contents: read
jobs:
  tests:
    runs-on: ubuntu-latest
    container: @IMAGE@
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm test
"""


def fichiers_ajoutes(r, v):
    ajouts = {}
    if r['sauvegardes']:
        script = (RACINE / 'extensions' / 'sauvegarde.sh').read_text(encoding='utf-8').replace('\r\n', '\n')
        ajouts['sauvegarde.sh'] = script.replace('@NOM@', v['identifiant']).replace(
            '@JOURS@', str(r['sauvegardes_jours']))
    if r['integration']:
        ajouts['.github/workflows/tests.yml'] = INTEGRATION.replace('@IMAGE@', r['image_node'])
    return ajouts


def avertissements(r, valeurs=None):
    valeurs = valeurs or {}
    liste = []
    if r['domaines_scripts']:
        liste.append('Des scripts externes sont autorisés : ils peuvent lire et agir à la place de vos visiteurs.')
    if r['domaines_images']:
        liste.append('Des images externes sont autorisées : ces sites voient l’adresse de vos visiteurs '
                     '(à indiquer dans la politique de confidentialité).')
    if not r['tests_avant']:
        liste.append('Les tests ne seront pas lancés avant un déploiement.')
    if r['cache_heures']:
        liste.append('Avec le cache, un visiteur peut garder un ancien script après une mise à jour.')
    if r['hsts_jours'] < 180:
        liste.append('HTTPS imposé moins de six mois : protection affaiblie.')
    if r['debit'] > 100:
        liste.append('Plus de 100 requêtes par seconde : la protection contre les abus devient faible.')
    if r['services']:
        liste.append('Services supplémentaires : leur sécurité et leurs mises à jour ne sont pas gérées.')
    if valeurs.get('RELAY_DEMO') == 'true':
        liste.append('Points relais fictifs : ne jamais les laisser sur un site qui vend.')
    if valeurs.get('STRIPE_SECRET_KEY', '').startswith('sk_live_'):
        liste.append('Clé Stripe réelle : le site de test utilisera aussi de vrais paiements si le .env est partagé.')
    return liste


# ---- Variables du fichier .env ----

def variable(cle, groupe, titre, motif=r'.{0,300}', aide='', secret=False, choix_=None):
    return {'cle': cle, 'groupe': groupe, 'titre': titre, 'motif': motif, 'aide': aide, 'secret': secret,
            'choix': choix_}


ADRESSE = r'[\w.+-]+@[\w.-]+\.[a-z]{2,}'
OUI_NON = {'': 'Par défaut (non)', 'true': 'Oui', 'false': 'Non'}

VARIABLES = [
    variable('SMTP_HOST', 'Envoi des e-mails', 'Serveur SMTP', r'[A-Za-z0-9.-]{0,200}', 'Obligatoire en production.'),
    variable('SMTP_PORT', 'Envoi des e-mails', 'Port SMTP', r'\d{0,5}', 'Par défaut : 587.'),
    variable('SMTP_USER', 'Envoi des e-mails', 'Identifiant SMTP'),
    variable('SMTP_PASS', 'Envoi des e-mails', 'Mot de passe SMTP', secret=True),
    variable('MAIL_FROM', 'Envoi des e-mails', 'Expéditeur', aide='Exemple : Ma boutique <no-reply@domaine.fr>'),
    variable('ADMIN_EMAILS', 'Administration', 'Adresses des administrateurs',
             rf'({ADRESSE}( *, *{ADRESSE})*)?', 'Séparées par des virgules.'),
    variable('CONTACT_EMAIL', 'Administration', 'Destinataire du formulaire de contact', rf'({ADRESSE})?'),
    variable('STRIPE_SECRET_KEY', 'Paiement Stripe', 'Clé secrète', r'((sk|rk)_(test|live)_[A-Za-z0-9]{8,})?',
             'Sans clé, la commande est désactivée. Commencer avec sk_test_.', True),
    variable('STRIPE_WEBHOOK_SECRET', 'Paiement Stripe', 'Secret du webhook', r'(whsec_[A-Za-z0-9]{8,})?', secret=True),
    variable('MR_ENSEIGNE', 'Points relais', 'Enseigne Mondial Relay', r'[A-Za-z0-9 ]{0,8}'),
    variable('MR_PRIVATE_KEY', 'Points relais', 'Clé privée Mondial Relay', secret=True),
    variable('RELAY_DEMO', 'Points relais', 'Points relais fictifs (essais)', choix_=OUI_NON),
    variable('SELLER_NAME', 'Facturation', 'Raison sociale',
             aide='Facturation remplie depuis « Ma boutique » : à saisir ici seulement pour la changer.'),
    variable('SELLER_ADDRESS', 'Facturation', 'Adresse', aide='Lignes séparées par « ; ».'),
    variable('SELLER_SIRET', 'Facturation', 'SIRET', r'(\d[\d ]{12,16})?'),
    variable('SELLER_LEGAL', 'Facturation', 'Statut', aide='Exemple : Entrepreneur individuel'),
    variable('SELLER_VAT_RATE', 'Facturation', 'Taux de TVA', r'(\d{1,2}([.,]\d)?)?', '0 : TVA non applicable.'),
    variable('SELLER_VAT_NUMBER', 'Facturation', 'Numéro de TVA', r'[A-Z0-9 ]{0,20}'),
    *[variable(f'{n}_CLIENT_{c}', 'Connexion par un autre compte', f'{t} : {libelle}', secret=c == 'SECRET')
      for n, t in (('GOOGLE', 'Google'), ('FACEBOOK', 'Facebook'), ('GITHUB', 'GitHub'))
      for c, libelle in (('ID', 'identifiant'), ('SECRET', 'secret'))],
    variable('ADS_PREVIEW', 'Publicité', 'Montrer les emplacements réservés', choix_=OUI_NON),
]

PAR_VARIABLE = {x['cle']: x for x in VARIABLES}


def fichier_valeurs(modele):
    if not re.fullmatch(r'[a-z0-9-]+', modele):
        raise Invalide('Nom de modèle invalide.')
    return SECRETS / f'{modele}.json'


def valeurs(modele):
    """Variables enregistrées pour un modèle, à part de celui-ci."""
    fichier = fichier_valeurs(modele)
    return json.loads(fichier.read_text(encoding='utf-8')) if fichier.is_file() else {}


def fusionner(anciennes, saisies):
    """Applique la saisie : une valeur vide efface, une clé absente est conservée."""
    if not isinstance(saisies, dict) or set(saisies) - set(PAR_VARIABLE):
        raise Invalide('Variable d’environnement inconnue.')
    resultat = dict(anciennes)
    for cle, x in saisies.items():
        v = PAR_VARIABLE[cle]
        x = str(x).strip()
        if x and (not re.fullmatch(v['motif'], x) or (v['choix'] and x not in v['choix'])
                  or any(ord(c) < 32 for c in x)):
            raise Invalide(f'{v["titre"]} : valeur invalide.')
        if v['secret'] and "'" in x:
            raise Invalide(f'{v["titre"]} : l’apostrophe n’est pas acceptée dans un fichier .env.')
        if x:
            resultat[cle] = x.replace("'", '’')
        else:
            resultat.pop(cle, None)
    return resultat


def enregistrer_valeurs(modele, contenu):
    fichier = fichier_valeurs(modele)
    if not contenu:
        fichier.unlink(missing_ok=True)
        return
    SECRETS.mkdir(exist_ok=True)
    fichier.write_text(json.dumps(contenu, ensure_ascii=False, indent=1), encoding='utf-8')


def ligne_env(cle, x):
    # Sans guillemets quand c'est possible : deploy.sh et check.sh lisent aussi ce fichier.
    return f'{cle}={x}' if re.fullmatch(r'[A-Za-z0-9_.,@:/+=-]*', x) else f"{cle}='{x}'"


def fichier_env(exemple, contenu, v):
    """Le .env du site, à partir de son .env.example."""
    table = {'BASE_URL': f'https://www.{v["domaine"]}', **contenu}
    lignes, vues = [], set()
    for ligne in exemple.splitlines():
        cle = ligne.split('=', 1)[0]
        if '=' in ligne and cle in table:
            ligne = ligne_env(cle, table[cle])
            vues.add(cle)
        lignes.append(ligne)
    lignes += [ligne_env(cle, x) for cle, x in table.items() if cle not in vues]
    return ('# Contient des secrets : ne jamais l’ajouter à Git. À copier dans le clone, sur le serveur.\n'
            + '\n'.join(lignes) + '\n')


def schema():
    return {'reglages': REGLAGES, 'variables': VARIABLES, 'service': SERVICE}

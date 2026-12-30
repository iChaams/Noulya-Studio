#!/usr/bin/env python3
"""Interface du générateur : py interface.py

Sert le formulaire et, sur la même adresse, rien d'autre que des fichiers fixes pour l'aperçu : le
navigateur garde les pages reçues et les affiche lui-même sous /preview/. Rien n'est gardé sur le serveur.

Sans réglage, accessible depuis ce poste seulement. Pour la mise en ligne :
CMS_ECOUTE (adresse d'écoute) et CMS_URL (adresse publique en HTTPS).
"""
import base64
import gzip
import io
import json
import mimetypes
import os
import re
import threading
import time
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import generateur as g

WEB = g.RACINE / 'web'
PORT = 8765
TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
         '.webp': 'image/webp'}
# Fichier → motif des textes modifiables.
SEGMENT_HTML = re.compile(r'>([^<>]+)<')
SEGMENT_JS = re.compile(r"'([A-ZÀ-Ý♡♥][^'\\\n]*)'")
# Chaînes du code qui ne sont pas des textes à traduire : méthodes HTTP, en-têtes, devise, tracés d'icônes.
TECHNIQUE = re.compile(r'GET|POST|PUT|PATCH|DELETE|Content-Type|[A-Z]{3}|M-?\d[\d\s.,a-zA-Z-]*|AdSense n.*')
NATURES = {'title': 'Titre de l’onglet du navigateur', 'h1': 'Grand titre', 'h2': 'Titre', 'h3': 'Sous-titre',
           'p': 'Paragraphe', 'a': 'Lien', 'button': 'Bouton', 'label': 'Libellé de champ', 'option': 'Choix de liste',
           'li': 'Élément de liste', 'summary': 'Volet dépliant', 'legend': 'Titre de formulaire', 'dt': 'Intitulé',
           'th': 'En-tête de tableau', 'small': 'Petite mention', 'strong': 'Texte en gras'}

ECOUTE = os.environ.get('CMS_ECOUTE', '127.0.0.1')
URL = os.environ.get('CMS_URL', '').rstrip('/')
LOCAUX = ('127.0.0.1', 'localhost')
TAILLE_MAXI = 20_000_000
# Adresse demandée → fichier de web/.
FICHIERS = {**{n: n for n in ('index.html', 'style.css', 'app.js', 'editeur.js', 'assistant.js', 'serveur.js',
                             'boutique.js')},
            '__sw.js': 'sw.js', '__modes.js': 'modes.js', '__selection.js': 'selection.js'}
# Borne le travail simultané quand plusieurs personnes utilisent le service.
travaux = threading.BoundedSemaphore(4)


def origines_interface():
    return [f'http://{h}:{PORT}' for h in LOCAUX] + ([URL] if URL else [])


def modeles():
    return sorted(p.name for p in g.MODELES.iterdir() if (p / 'site.json').is_file())


def motif(chemin):
    return (SEGMENT_JS, "'", "'") if chemin.endswith('.js') else (SEGMENT_HTML, '>', '<')


def pages():
    return (['public/layout.js'] + [f'public/{p.name}' for p in sorted((g.NOYAU / 'public').glob('*.html'))]
            + ['src/mail.js'])


def textes(nom):
    """Textes affichés de chaque page, avec leur valeur actuelle dans le modèle."""
    dossier, site = g.charger(nom)
    v, t, c = g.variables(site), g.theme(site), g.catalogue(site)
    resultat = {}
    for chemin in pages():
        propre = dossier / 'fichiers' / chemin
        source = g.lire(propre if propre.is_file() else g.NOYAU / chemin)
        if propre.is_file():
            table = {f'@@{k}@@': x for k, x in v.items()}
        else:
            table = {**g.regles(chemin, v, t, c)[0], **site.get('textes', {}).get(chemin, {})}
        expression, avant, apres = motif(chemin)
        segments = {}
        for trouve in expression.finditer(source):
            segment = trouve.group(1)
            if not re.search(r'[A-Za-zÀ-ÿ]', segment) or (chemin.endswith('.js') and TECHNIQUE.fullmatch(segment)):
                continue
            valeur = f'{avant}{segment}{apres}'
            if table:
                recherche = '|'.join(map(re.escape, sorted(table, key=len, reverse=True)))
                valeur = re.sub(recherche, lambda m: g.developper(table[m.group(0)], v, chemin), valeur)
            balises = re.findall(r'<([a-z][a-z0-9]*)', source[:trouve.start() + 1])
            nature = ('E-mail envoyé' if chemin == 'src/mail.js'
                      else 'Menu, en-tête ou pied de page' if chemin.endswith('.js')
                      else NATURES.get(balises[-1] if balises else '', 'Texte'))
            segments.setdefault(segment, (valeur[1:-1], nature))
        resultat[chemin] = [{'cle': k, 'valeur': x, 'nature': n} for k, (x, n) in segments.items()]
    return resultat


def couleur(valeur):
    valeur = valeur.lower()
    return '#' + ''.join(c * 2 for c in valeur[1:]) if re.fullmatch(r'#[0-9a-f]{3}', valeur) else valeur


def hexa(couleurs):
    """Les champs couleur du navigateur exigent six chiffres."""
    return {k: couleur(x) if x.startswith('#') else x for k, x in couleurs.items()}


def liste_themes():
    resultat = {}
    for nom in g.themes():
        t = g.charger_theme(nom)
        resultat[nom] = {'nom': t['nom'], 'description': t['description'], 'couleurs': hexa(t['couleurs']),
                         'entete': g.entete({'modele_theme': nom}), 'animations': t['animations'],
                         'banniere': t['banniere'], 'categorie': t['categorie'], 'fond': bool(t['fond'])}
    return resultat


def lire_modele(nom, propre=None):
    """État d'un modèle, ou d'un projet repris quand « propre » est fourni."""
    dossier, site = g.charger(nom)
    site = propre or site
    image = next((f'banniere.{x}' for x in g.BANNIERES if (dossier / 'fichiers' / 'public' / f'banniere.{x}').is_file()), '')
    return {'site': site, 'theme': hexa(g.theme(site)), 'themes': liste_themes(), 'textes': textes(nom), 'banniere': image,
            'entete': g.entete(site), 'animations': g.animations(site), 'reference': site.get('reference') is True,
            'schema': {'types': g.blocs.TYPES, 'style': g.blocs.STYLE},
            'serveur': g.serveur.schema(), 'boutique': g.boutique.schema()}


def variables_saisies(demande):
    """Seulement ce que le visiteur a saisi : le dossier secrets/ du poste n'est jamais lu ici."""
    try:
        return g.serveur.fusionner({}, demande.get('variables', {}))
    except g.serveur.Invalide as e:
        raise g.Erreur(str(e)) from e


def brouillon(demande):
    """Applique le formulaire au modèle source, sans rien écrire."""
    source = demande['source']
    dossier, site = g.charger(source)
    formulaire = demande['site']
    for cle in ('identifiant', 'domaine', 'nom', 'editeur', 'serveur', 'catalogue'):
        if cle == 'serveur':
            site[cle] = {**site[cle], **formulaire[cle]}
        else:
            site[cle] = formulaire[cle]
    if not site['catalogue'].get('categorie_guide'):
        site['catalogue'].pop('categorie_guide', None)
    for cle in ('depot', 'contact', 'enseigne', 'css', 'mise_en_page', 'publicite', 'promo', 'pages', 'pages_ajoutees',
                'effets', 'styles', 'infra', 'boutique'):
        if formulaire.get(cle):
            site[cle] = formulaire[cle]
        else:
            site.pop(cle, None)
    habillage = formulaire.get('modele_theme') or g.THEME_DEFAUT
    defauts = g.charger_theme(habillage)['couleurs']
    if habillage != g.THEME_DEFAUT:
        site['modele_theme'] = habillage
    else:
        site.pop('modele_theme', None)
    ecarts = {cle: valeur for cle, valeur in formulaire['theme'].items()
              if couleur(valeur) != couleur(defauts.get(cle, ''))}
    if ecarts:
        site['theme'] = ecarts
    else:
        site.pop('theme', None)

    # Seuls les réglages qui diffèrent du thème sont gardés dans le modèle.
    reference = {'modele_theme': habillage}
    for cle, obtenir in (('entete', g.entete), ('animations', g.animations)):
        site.pop(cle, None)
        attendu = obtenir(reference)
        choisi = formulaire.get(cle)
        if not choisi:
            continue
        if cle == 'entete':
            ecarts = {k: x for k, x in choisi.items() if attendu.get(k) != x}
            if ecarts:
                site[cle] = ecarts
        elif choisi != attendu:
            site[cle] = choisi

    ajouts = {}
    for chemin, modifications in demande.get('textes', {}).items():
        if chemin not in pages():
            raise g.Erreur(f'Page non modifiable : {chemin}')
        _expression, avant, apres = motif(chemin)
        propre = dossier / 'fichiers' / chemin
        noyau = g.lire(g.NOYAU / chemin)
        # Seuls les textes proposés se remplacent : une clé libre réécrirait du code.
        connus = {m.group(1) for m in _expression.finditer(g.lire(propre) if propre.is_file() else noyau)}
        for cle, texte in modifications.items():
            if cle not in connus:
                continue
            texte = ' '.join(texte.splitlines())
            if chemin.endswith('.js'):
                texte = texte.replace("'", '’').replace('\\', '')
            else:
                texte = texte.replace('<', '‹').replace('>', '›')
            ancien, nouveau = f'{avant}{cle}{apres}', f'{avant}{texte}{apres}'
            if propre.is_file():
                contenu = ajouts.get(chemin, g.lire(propre))
                ajouts[chemin] = contenu.replace(ancien, nouveau)
            else:
                table = site.setdefault('textes', {}).setdefault(chemin, {})
                reste = noyau.replace(ancien, '')
                for deja in [k for k in table if k in ancien and k not in reste]:
                    del table[deja]
                table[ancien] = nouveau

    for nom, svg in demande.get('images', {}).items():
        if nom == 'banniere':
            ajouts.update(banniere(dossier, svg))
            continue
        if g.blocs.NOM_IMAGE.fullmatch(nom):
            extension, contenu = image_envoyee(svg)
            if not nom.endswith(f'.{extension}'):
                raise g.Erreur(f'Image refusée : {nom}.')
            ajouts[f'public/{nom}'] = contenu
            continue
        if not re.fullmatch(r'logo\.svg|art-[a-z-]+\.svg', nom) or '<svg' not in svg:
            raise g.Erreur(f'Image refusée : {nom} (SVG attendu).')
        ajouts[f'public/{nom}'] = svg
    return source, site, ajouts


def banniere(dossier, valeur):
    """Nouvelle image de bannière (URL « data: »), ou retrait si la valeur est vide."""
    ajouts = {f'public/banniere.{x}': None for x in g.BANNIERES
              if (dossier / 'fichiers' / 'public' / f'banniere.{x}').is_file()}
    if not valeur:
        return ajouts
    extension, contenu = image_envoyee(valeur)
    ajouts[f'public/banniere.{extension}'] = contenu
    return ajouts


def image_envoyee(valeur):
    """Extension et contenu d'une image reçue en URL « data: », après contrôle de sa signature."""
    trouve = re.fullmatch(r'data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)', valeur)
    if not trouve:
        raise g.Erreur('Image refusée : JPEG, PNG ou WebP attendu.')
    contenu = base64.b64decode(trouve[2], validate=True)
    signature = {'jpeg': contenu.startswith(b'\xff\xd8\xff'), 'png': contenu.startswith(b'\x89PNG'),
                 'webp': contenu[:4] == b'RIFF' and contenu[8:12] == b'WEBP'}
    if not signature[trouve[1]] or len(contenu) > 2_000_000:
        raise g.Erreur('Image refusée : fichier invalide ou de plus de 2 Mo.')
    return 'jpg' if trouve[1] == 'jpeg' else trouve[1], contenu


def construire(demande, annoter=False, plans=None):
    """Le site demandé, construit en mémoire."""
    source, site, ajouts = brouillon(demande)
    if ajouts or site != g.charger(source)[1]:
        site.pop('reference', None)
    return g.construire(source, site, ajouts, annoter=annoter, plans=plans)


def apercu(demande):
    """Les pages à afficher : le navigateur les garde et les sert lui-même."""
    plans = {}
    site, _v, sortie = construire(demande, annoter=True, plans=plans)
    fichiers = {}
    for chemin, contenu in sortie.items():
        if not chemin.startswith('public/'):
            continue
        if chemin.endswith('.html'):
            contenu = contenu.replace(
                b'</body>', b'<script src="/__modes.js"></script><script src="/__selection.js"></script></body>')
        try:
            fichiers[chemin[7:]] = contenu.decode('utf-8')
        except UnicodeDecodeError:
            fichiers[chemin[7:]] = {'b64': base64.b64encode(contenu).decode('ascii')}
    c = g.catalogue(site)
    return {'fichiers': fichiers, 'demo': {k: c[k] for k in ('categories', 'matiere', 'finitions')},
            'restes': g.restes(site, sortie), 'plans': plans,
            'avertissements': (g.serveur.avertissements(g.reglages_serveur(site), variables_saisies(demande))
                               + g.boutique.avertissements(g.reglages_boutique(site)))}


def code(demande):
    """Fichiers produits, à consulter ; le .env et ses secrets n'en font pas partie."""
    _site, _v, sortie = construire(demande)
    fichiers = {}
    for chemin, contenu in sorted(sortie.items()):
        try:
            fichiers[chemin] = contenu.decode('utf-8')
        except UnicodeDecodeError:
            fichiers[chemin] = None
    return {'fichiers': fichiers}


def projet(demande, valeurs):
    """Fichier à rouvrir plus tard : tous les réglages, sans les secrets."""
    variables = {k: x for k, x in valeurs.items() if not g.serveur.PAR_VARIABLE[k]['secret']}
    return {'format': 'boutique-projet', 'version': 1,
            **{cle: demande.get(cle, {}) for cle in ('source', 'site', 'textes', 'images')}, 'variables': variables}


def archive(identifiant, sortie, fiche):
    tampon = io.BytesIO()
    contenus = {f'{identifiant}/{chemin}': contenu for chemin, contenu in sorted(sortie.items())}
    contenus[f'{identifiant}-projet.json'] = json.dumps(fiche, ensure_ascii=False, indent=1).encode('utf-8')
    with zipfile.ZipFile(tampon, 'w') as zip_:
        for chemin, contenu in contenus.items():
            entree = zipfile.ZipInfo(chemin, time.localtime()[:6])
            entree.create_system = 3  # Unix : les scripts restent exécutables à l'extraction.
            droits = 0o755 if chemin.rsplit('/', 1)[-1] in g.EXECUTABLES else 0o644
            entree.external_attr = (0o100000 | droits) << 16
            entree.compress_type = zipfile.ZIP_DEFLATED
            zip_.writestr(entree, contenu)
    return tampon.getvalue()


def telecharger(demande):
    _site, v, sortie = construire(demande)
    valeurs = variables_saisies(demande)
    g.ajouter_env(sortie, v, valeurs)
    return v['identifiant'], archive(v['identifiant'], sortie, projet(demande, valeurs))


def action(chemin, demande):
    if chemin == '/api/apercu':
        return apercu(demande)
    if chemin == '/api/code':
        return code(demande)
    if chemin == '/api/projet':
        if demande.get('format') != 'boutique-projet':
            raise g.Erreur('Ce fichier n’est pas un projet du générateur.')
        source, site, _ajouts = brouillon(demande)
        variables_saisies(demande)
        return lire_modele(source, site)
    raise g.Erreur('Action inconnue.')


class Interface(BaseHTTPRequestHandler):
    # Coupe les connexions qui n'envoient rien.
    timeout = 30

    def log_message(self, *args):
        pass

    def hote_admis(self):
        # Refuse un autre nom d'hôte : un site tiers ne doit pas atteindre ce serveur par rebond DNS.
        admis = {f'{h}:{self.server.server_address[1]}' for h in LOCAUX}
        if URL:
            admis.add(urlsplit(URL).netloc)
        return self.headers.get('Host') in admis

    def repondre(self, contenu, type_, code=200, entetes=()):
        compresse = (type_ == 'application/json' and len(contenu) > 2000
                     and 'gzip' in self.headers.get('Accept-Encoding', ''))
        if compresse:
            contenu = gzip.compress(contenu, 5)
        self.send_response(code)
        if type_.startswith(('text/', 'application/json')):
            type_ += '; charset=utf-8'
        self.send_header('Content-Type', type_)
        if compresse:
            self.send_header('Content-Encoding', 'gzip')
        self.send_header('Content-Length', str(len(contenu)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        # L'aperçu vient du navigateur (sw.js) : seules les pages du générateur sortent d'ici.
        self.send_header('X-Frame-Options', 'DENY')
        for nom, valeur in entetes:
            self.send_header(nom, valeur)
        self.end_headers()
        try:
            self.wfile.write(contenu)
        except ConnectionError:
            pass  # Page rechargée avant la fin de l'envoi.

    def json(self, donnees, code=200):
        self.repondre(json.dumps(donnees, ensure_ascii=False).encode('utf-8'), 'application/json', code)

    def fichier(self, nom, contenu):
        type_ = TYPES.get(Path(nom).suffix) or mimetypes.guess_type(nom)[0] or 'application/octet-stream'
        self.repondre(contenu, type_)

    def do_GET(self):
        url = urlsplit(self.path)
        if not self.hote_admis():
            return self.json({'error': 'Refusé.'}, 403)
        try:
            if url.path == '/api/modeles':
                return self.json({'modeles': modeles()})
            if url.path == '/api/modele':
                return self.json(lire_modele(parse_qs(url.query).get('nom', [''])[0]))
        except (g.Erreur, ValueError, KeyError) as e:
            return self.json({'error': str(e)}, 400)
        nom = url.path.lstrip('/') or 'index.html'
        if nom in FICHIERS:
            return self.fichier(nom, (WEB / FICHIERS[nom]).read_bytes())
        illustration = re.fullmatch(r'theme-fond/([a-z0-9-]+)\.svg', nom)
        if illustration and (g.THEMES / illustration[1] / 'fond.svg').is_file():
            return self.fichier(nom, (g.THEMES / illustration[1] / 'fond.svg').read_bytes())
        return self.json({'error': 'Introuvable.'}, 404)

    def do_POST(self):
        origine = self.headers.get('Origin', '')
        taille = self.headers.get('Content-Length', '')
        if (not self.hote_admis() or origine not in origines_interface()
                or urlsplit(origine).netloc != self.headers.get('Host')
                or self.headers.get('Content-Type') != 'application/json' or not taille.isdigit()
                or int(taille) > TAILLE_MAXI):
            return self.json({'error': 'Refusé.'}, 403)
        try:
            demande = json.loads(self.rfile.read(int(taille)))
            chemin = urlsplit(self.path).path
            with travaux:
                if chemin == '/api/telecharger':
                    identifiant, contenu = telecharger(demande)
                else:
                    return self.json(action(chemin, demande))
            self.repondre(contenu, 'application/zip', entetes=[
                ('Content-Disposition', f'attachment; filename="{identifiant}.zip"')])
        except (g.Erreur, ValueError, KeyError, TypeError, AttributeError) as e:
            self.json({'error': str(e)}, 400)
        except Exception as e:  # Imprévu : un message vaut mieux qu'une coupure.
            print(f'{type(e).__name__} : {e}', flush=True)
            self.json({'error': 'Erreur inattendue du générateur.'}, 500)


def main():
    serveur = ThreadingHTTPServer((ECOUTE, PORT), Interface)
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    adresse = URL or f'http://127.0.0.1:{PORT}/'
    print(f'Interface : {adresse} (Ctrl+C pour arrêter)', flush=True)
    if not URL:
        webbrowser.open(adresse)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()

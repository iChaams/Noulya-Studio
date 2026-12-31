#!/usr/bin/env python3
"""Génère une boutique dans sorties/<identifiant>/ à partir de noyau/ et d'un modèle.

    py generateur.py generer exemple-bougies [--forcer]
    py generateur.py verifier
"""
import argparse
import hashlib
import html
import json
import re
import sys
import time
from pathlib import Path

import blocs
import boutique
import disposition
import serveur

RACINE = Path(__file__).resolve().parent
NOYAU = RACINE / 'noyau'
MODELES = RACINE / 'modeles'
THEMES = RACINE / 'themes'
THEME_DEFAUT = 'classique'
EMPLACEMENTS = ('index', 'catalogue', 'produit')
BANNIERES = ('jpg', 'png', 'webp')
POSITIONS = ('haut', 'gauche', 'droite')
MENUS = ('visible', 'bouton', 'mobile')
LARGEURS = ('etroite', 'moyenne', 'large')
PLACES = ('gauche', 'centre', 'droite')
ELEMENTS = ('marque', 'recherche', 'compte', 'panier', 'menu')
LIENS = ('accueil', 'catalogue', 'categories', 'presentation', 'contact')
ANIMATIONS = ('aucune', 'douces', 'vives')
# Disposition écrite dans le noyau (public/layout.js).
ENTETE_DEFAUT = {
    'position': 'haut', 'menu': 'visible', 'largeur': 'moyenne', 'fixe': False,
    'elements': [{'id': i, 'ligne': ligne, 'position': p, 'visible': True} for i, ligne, p in (
        ('marque', 1, 'gauche'), ('recherche', 1, 'centre'), ('compte', 1, 'droite'), ('panier', 1, 'droite'),
        ('menu', 2, 'centre'))],
    'liens_masques': [],
}
SORTIES = RACINE / 'sorties'

TEXTES = {'.js', '.json', '.html', '.css', '.svg', '.md', '.sh', '.yml', '.conf', '.example', ''}
EXECUTABLES = ('deploy.sh', 'check.sh', 'sauvegarde.sh')

# Valeurs écrites dans le noyau : ce sont les repères remplacés.
ORIGINE = {
    'theme': {
        'fond': '#faf8f4', 'carte': '#fff', 'texte': '#1c1a17', 'attenue': '#756f66', 'accent': '#1c1a17',
        'or': '#9a7a45', 'ligne': '#e8e2d8', 'surface': '#f3eee6', 'bordure_champ': '#d6cfc3',
        'police_titres': "'Cormorant Garamond', Georgia, 'Times New Roman', serif",
    },
    'categories': {'nouveautes': 'Nouveautés', 'collections': 'Collections', 'accessoires': 'Accessoires'},
    'matiere': 'Matière à préciser',
    'finitions': {'standard': 'Standard', 'premium': 'Premium'},
    'guide': 'collections',
}


LIENS_AJOUTES = 'const PAGES_AJOUTEES = [];'


class Erreur(Exception):
    pass


def controle(valeur, motif, champ):
    # Courtes par nature : ces valeurs sont recopiées des centaines de fois dans le site.
    if not isinstance(valeur, str) or len(valeur) > 300 or not re.fullmatch(motif, valeur):
        raise Erreur(f'{champ} : valeur invalide ({str(valeur)[:100]!r}).')
    return valeur


def libelle(valeur, champ):
    # L'apostrophe typographique évite de casser les chaînes JavaScript et shell.
    if isinstance(valeur, str):
        valeur = valeur.replace("'", '’')
    return controle(valeur, r'[\w ’.&-]{1,60}', champ)


class Memoire:
    """Fichier d'un brouillon pas encore enregistré."""

    def __init__(self, texte):
        self.texte = texte

    def read_text(self, encoding='utf-8'):
        return self.texte

    def read_bytes(self):
        return self.texte if isinstance(self.texte, bytes) else self.texte.encode('utf-8')


def charger(nom, site=None):
    dossier = MODELES / controle(nom, r'[a-z0-9-]+', 'modèle')
    fichier = dossier / 'site.json'
    if not fichier.is_file():
        raise Erreur(f'Modèle introuvable : {fichier}')
    if site is None:
        site = json.loads(fichier.read_text(encoding='utf-8'))
    connues = {'reference', 'identifiant', 'depot', 'domaine', 'contact', 'nom', 'enseigne', 'editeur',
               'serveur', 'modele_theme', 'theme', 'css', 'mise_en_page', 'entete', 'animations', 'catalogue',
               'textes', 'exclure', 'mots_interdits', 'publicite', 'promo', 'pages', 'pages_ajoutees', 'effets', 'styles',
               'infra', 'boutique'}
    obligatoires = {'identifiant', 'domaine', 'nom', 'editeur', 'serveur', 'catalogue'}
    if set(site) - connues:
        raise Erreur(f'Clés inconnues : {", ".join(sorted(set(site) - connues))}')
    if obligatoires - set(site):
        raise Erreur(f'Clés manquantes : {", ".join(sorted(obligatoires - set(site)))}')
    return dossier, site


def variables(site):
    identifiant = controle(site['identifiant'], r'[a-z][a-z0-9-]{1,30}', 'identifiant')
    domaine = controle(site['domaine'], r'(?!www\.)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}', 'domaine')
    nom = libelle(site['nom'], 'nom')
    serveur = site['serveur']
    return {
        'identifiant': identifiant,
        'IDENTIFIANT': identifiant.upper().replace('-', '_'),
        'depot': controle(site.get('depot', identifiant), r'[A-Za-z0-9._-]{1,60}', 'depot'),
        'domaine': domaine,
        'contact': controle(site.get('contact', f'contact@{domaine}'), r'[\w.+-]+@[\w.-]+\.[a-z]{2,}', 'contact'),
        'nom': nom,
        'enseigne': libelle(site.get('enseigne', nom), 'enseigne'),
        'editeur': libelle(site['editeur']['nom'], 'editeur.nom'),
        'ville': libelle(site['editeur']['ville'], 'editeur.ville'),
        'ip_locale': controle(serveur['ip_locale'], r'(\d{1,3}\.){3}\d{1,3}', 'serveur.ip_locale'),
        'autres_sites': controle(serveur.get('autres_sites', ''), r'[a-z0-9 -]*', 'serveur.autres_sites'),
        'dkim': controle(serveur.get('selecteur_dkim', 'default'), r'[A-Za-z0-9_-]+', 'serveur.selecteur_dkim'),
    }


TEXTE_LEGAL = r'[^<>&"\\\x00-\x1f]{0,200}'
MENTIONS = {
    'forme': TEXTE_LEGAL, 'adresse': TEXTE_LEGAL, 'siret': r'(\d[\d ]{12,16})?',
    'tva_taux': r'(\d{1,2}([.,]\d)?)?', 'tva_numero': r'[A-Z0-9 ]{0,20}', 'produits': TEXTE_LEGAL,
    'delai': TEXTE_LEGAL, 'mediateur': TEXTE_LEGAL, 'exclusions': TEXTE_LEGAL, 'directeur': TEXTE_LEGAL,
    'hebergeur': TEXTE_LEGAL, 'journaux': TEXTE_LEGAL,
}
MOIS = ('janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre',
        'novembre', 'décembre')


def mentions(site):
    """Informations légales facultatives du vendeur (clé « editeur »)."""
    editeur = site['editeur']
    if set(editeur) - {'nom', 'ville', *MENTIONS}:
        raise Erreur('editeur : champ inconnu.')
    resultat = {}
    for cle, motif in MENTIONS.items():
        x = editeur.get(cle, '')
        if isinstance(x, str):
            x = x.strip().replace("'", '’')
        resultat[cle] = controle(x, motif, f'editeur.{cle}')
    return resultat


def identite_complete(m):
    return bool(m['adresse'] and m['siret'])


def tva(m):
    if m['tva_numero']:
        return f'numéro de TVA {m["tva_numero"]}'
    return '' if float(m['tva_taux'].replace(',', '.') or 0) else 'TVA non applicable, art. 293 B du CGI'


def vendeur(site, v):
    """Variables de facturation déduites des informations légales."""
    m = mentions(site)
    if not identite_complete(m):
        return {}
    valeurs = {
        'SELLER_NAME': v['editeur'], 'SELLER_ADDRESS': f'{m["adresse"]};{v["ville"]}', 'SELLER_SIRET': m['siret'],
        'SELLER_LEGAL': m['forme'], 'SELLER_VAT_RATE': m['tva_taux'], 'SELLER_VAT_NUMBER': m['tva_numero'],
    }
    return {cle: x for cle, x in valeurs.items() if x}


def completer_mentions(chemin, contenu, v, m):
    """Remplit les « [À COMPLÉTER] » des pages légales avec ce qui a été saisi."""
    page = chemin.removeprefix('public/').removesuffix('.html')
    if page not in ('cgv', 'conditions', 'mentions-legales', 'confidentialite', 'confidentialite-vitrine'):
        return contenu
    identite = f'{v["editeur"]}, {v["ville"]}'
    table = {
        '[À COMPLÉTER : nature des produits]': m['produits'],
        '[À COMPLÉTER : délai de préparation]': m['delai'],
        '[À COMPLÉTER : nom et coordonnées du médiateur]': m['mediateur'],
    }
    if identite_complete(m):
        parties = [v['editeur'], m['forme'], m['adresse'], v['ville'], f'SIRET {m["siret"]}']
        complete = ', '.join(x for x in (*parties, tva(m)) if x)
        aujourdhui = time.localtime()
        jour = '1er' if aujourdhui.tm_mday == 1 else aujourdhui.tm_mday
        directeur = m['directeur'] or v['editeur']
        table.update({
            '[À COMPLÉTER : nom ou raison sociale, forme juridique, adresse, numéro SIRET, numéro de TVA ou mention '
            '« TVA non applicable, art. 293 B du CGI »]': complete,
            '[À COMPLÉTER : nom ou raison sociale, forme juridique, adresse, numéro SIRET le cas échéant]': complete,
            'Directeur de la publication : [À COMPLÉTER]': f'Directeur de la publication : {directeur}',
            f'Directeur de la publication : {v["editeur"]}.': f'Directeur de la publication : {directeur}.',
            '[À COMPLÉTER : nom, adresse et téléphone de l’hébergeur]':
                m['hebergeur'] or 'le site est hébergé par son éditeur, sur son propre serveur',
            '[À COMPLÉTER : date]': f'{jour} {MOIS[aujourdhui.tm_mon - 1]} {aujourdhui.tm_year}',
            '[À COMPLÉTER : durée, 6 à 12 mois recommandés]': m['journaux'] or '12 mois au maximum',
            ' [À COMPLÉTER : autres exclusions éventuelles.]': f' {m["exclusions"]}' if m['exclusions'] else '',
            f'{identite}, France<br>': ', '.join(x for x in (v['editeur'], m['forme'], m['adresse'], v['ville'])
                                                 if x) + f', France<br>\nSIRET : {m["siret"]}<br>'
                                       + (f'\n{tva(m)[0].upper()}{tva(m)[1:]}<br>' if tva(m) else ''),
            f'{identite}, éditeur': f'{v["editeur"]}, {m["adresse"]}, {v["ville"]}, éditeur',
        })
    for ancien, nouveau in table.items():
        # Seules les exclusions, facultatives, peuvent disparaître.
        if nouveau or 'exclusions' in ancien:
            contenu = contenu.replace(ancien, nouveau)
    if page == 'cgv' and '[À COMPLÉTER' not in contenu:
        contenu = re.sub(r'<p class="hint">Projet à compléter[^<]*</p>\n?', '', contenu)
    return contenu


def publicite(site):
    """Identifiant éditeur AdSense et pages qui réservent un emplacement."""
    reglages = site.get('publicite', {})
    if not isinstance(reglages, dict) or set(reglages) - {'editeur', 'emplacements'}:
        raise Erreur('publicite : « editeur » et « emplacements » seulement.')
    editeur = reglages.get('editeur', '')
    if editeur and not re.fullmatch(r'pub-\d{16}', str(editeur)):
        raise Erreur('publicite.editeur : identifiant attendu sous la forme pub- suivi de 16 chiffres.')
    emplacements = reglages.get('emplacements', list(EMPLACEMENTS))
    if not isinstance(emplacements, list) or set(emplacements) - set(EMPLACEMENTS):
        raise Erreur(f'publicite.emplacements : {", ".join(EMPLACEMENTS)}.')
    return {'editeur': editeur, 'emplacements': emplacements}


def promo(site):
    """Barre d'annonce et pastille de la bannière."""
    reglages = site.get('promo', {})
    if not isinstance(reglages, dict) or set(reglages) - {'bandeau', 'lien', 'pastille'}:
        raise Erreur('promo : « bandeau », « lien » et « pastille » seulement.')
    resultat = {}
    for cle, motif in (('bandeau', r'[^<>\x00-\x1f]{0,120}'), ('lien', r'(/(?!/)[\w./?=&#-]{0,100})?'),
                       ('pastille', r'[^<>\x00-\x1f]{0,30}')):
        resultat[cle] = controle(reglages.get(cle, ''), motif, f'promo.{cle}').strip()
    return resultat


def habiller_promo(contenu, chemin, reglages):
    if reglages['bandeau']:
        texte = html.escape(reglages['bandeau'])
        balise, attribut = ('a', f' href="{html.escape(reglages["lien"])}"') if reglages['lien'] else ('p', '')
        contenu = re.sub(r'<body\b[^>]*>', lambda m: f'{m[0]}\n<{balise} class="annonce"{attribut}>{texte}</{balise}>',
                         contenu, count=1)
    if reglages['pastille'] and chemin == 'public/index.html':
        texte = html.escape(reglages['pastille'])
        contenu = re.sub(r'<section\b[^>]*\bclass="(?:[^"]*\s)?hero(?:\s[^"]*)?"[^>]*>',
                         lambda m: f'{m[0]}\n<span class="pastille">{texte}</span>', contenu, count=1)
    return contenu


def css_valide(css):
    if not isinstance(css, str) or len(css) > 100_000 or re.search(
            r'@import|</style|url\(\s*(?:[\'"]\s*)?(https?:|//|data:)', css, re.IGNORECASE):
        raise Erreur('CSS refusé : pas de @import, de data: ni de ressource externe (politique de sécurité).')
    return css.replace('\r\n', '\n').strip()


def charger_theme(nom):
    dossier = THEMES / controle(nom, r'[a-z0-9-]+', 'thème')
    fichier = dossier / 'theme.json'
    if not fichier.is_file():
        raise Erreur(f'Thème introuvable : {nom}')
    donnees = json.loads(fichier.read_text(encoding='utf-8'))
    if set(donnees) - {'nom', 'description', 'couleurs', 'mise_en_page', 'entete', 'animations', 'banniere',
                       'immersif', 'categorie'}:
        raise Erreur(f'Thème {nom} : clé inconnue.')
    categorie = donnees.get('categorie', 'immersif' if donnees.get('immersif') is True else 'classique')
    if categorie not in ('immersif', 'anime', 'classique'):
        raise Erreur(f'Thème {nom} : catégorie « immersif », « anime » ou « classique ».')
    if set(donnees.get('couleurs', {})) - set(ORIGINE['theme']):
        raise Erreur(f'Thème {nom} : couleur inconnue.')
    if not disposition.valide(donnees.get('mise_en_page', {})):
        raise Erreur(f'Thème {nom} : mise en page invalide.')
    feuille = dossier / 'theme.css'
    css = css_valide(feuille.read_text(encoding='utf-8')) if feuille.is_file() else ''
    propre = css
    immersif = donnees.get('immersif') is True
    if immersif:  # Mise en scène commune : grande image, fond fixe et apparitions au défilement.
        css = f'{css_valide(lire(RACINE / "animations" / "immersif.css"))}\n\n{css}'
    illustration = dossier / 'fond.svg'
    return {'nom': donnees.get('nom', nom), 'description': donnees.get('description', ''),
            'immersif': immersif, 'categorie': categorie, 'fond': illustration if illustration.is_file() else None,
            'couleurs': {**ORIGINE['theme'], **donnees.get('couleurs', {})},
            'mise_en_page': donnees.get('mise_en_page', {}), 'entete': donnees.get('entete', {}),
            'animations': donnees.get('animations', 'aucune'),             'banniere': donnees.get('banniere', 'haut'), 'css': css, 'css_propre': propre}


def entete(site):
    """Disposition de l'en-tête : valeurs par défaut, puis thème, puis réglages du site."""
    propre = site.get('entete', {})
    du_theme = charger_theme(site.get('modele_theme', THEME_DEFAUT))['entete']
    if not isinstance(propre, dict) or set(propre) - set(ENTETE_DEFAUT):
        raise Erreur('entete : clé inconnue.')
    e = {**ENTETE_DEFAUT, **du_theme, **propre}
    for cle, choix in (('position', POSITIONS), ('menu', MENUS), ('largeur', LARGEURS)):
        if e[cle] not in choix:
            raise Erreur(f'entete.{cle} : {", ".join(choix)}.')
    if not isinstance(e['fixe'], bool) or not isinstance(e['liens_masques'], list) or set(e['liens_masques']) - set(LIENS):
        raise Erreur('entete : « fixe » ou « liens_masques » invalide.')
    elements = e['elements']
    facultatives = ('ancre', 'largeur', 'hauteur')
    obligatoires = ('id', 'ligne', 'position', 'visible')

    def est_boite(identifiant):
        return bool(disposition.NOM_BOITE.fullmatch(str(identifiant)))

    def correct(x):
        permises = facultatives + (tuple(disposition.BOITE) if est_boite(x.get('id')) else ())
        return (set(obligatoires) <= set(x) <= set(obligatoires + permises) and x['ligne'] in (1, 2, 3)
                and x['position'] in PLACES and isinstance(x['visible'], bool)
                and all(x.get(c, '') in disposition.TAILLES + ('',) for c in ('largeur', 'hauteur'))
                and all(x[c] in choix for c, choix in disposition.BOITE.items() if c in x))

    identifiants = [str(x.get('id')) for x in elements] if isinstance(elements, list) else []
    if (len(identifiants) != len(set(identifiants))
            or sorted(i for i in identifiants if not est_boite(i)) != sorted(ELEMENTS)
            or not all(correct(x) for x in elements)):
        raise Erreur('entete.elements : chaque élément une fois, avec ligne (1 à 3), position et visible.')
    cibles = {}
    for x in elements:
        if x.get('ancre'):
            cote, _, cible = str(x['ancre']).partition(':')
            if cote not in disposition.LIENS or cible not in identifiants or (cote == 'dedans' and not est_boite(cible)):
                raise Erreur('entete.elements : ancre attendue sous la forme « côté:élément ».')
            cibles[x['id']] = cible
    if any(disposition.boucle(cle, cibles) for cle in cibles):
        raise Erreur('entete.elements : des ancres se référencent en boucle.')
    return {**{cle: e[cle] for cle in ENTETE_DEFAUT},
            'elements': [{cle: x[cle] for cle in (*obligatoires, *facultatives, *disposition.BOITE)
                          if cle in obligatoires or x.get(cle)} for x in elements]}


def ligne_entete(e):
    return 'const ENTETE = ' + json.dumps(e, separators=(',', ':')) + ';'


def animations(site):
    niveau = site.get('animations', charger_theme(site.get('modele_theme', THEME_DEFAUT))['animations'])
    if niveau not in ANIMATIONS:
        raise Erreur(f'animations : {", ".join(ANIMATIONS)}.')
    return niveau


def themes():
    return sorted(p.name for p in THEMES.iterdir() if (p / 'theme.json').is_file())


def mise_en_page(site):
    propre = site.get('mise_en_page', {})
    if not disposition.valide(propre):
        raise Erreur('mise_en_page : structure invalide.')
    return disposition.fusionner(charger_theme(site.get('modele_theme', THEME_DEFAUT))['mise_en_page'], propre)


def theme(site):
    choix = site.get('theme', {})
    if set(choix) - set(ORIGINE['theme']):
        raise Erreur('theme : clé inconnue.')
    resultat = {**charger_theme(site.get('modele_theme', THEME_DEFAUT))['couleurs'], **choix}
    for cle, valeur in resultat.items():
        motif = r"[\w ',-]{1,120}" if cle == 'police_titres' else r'#([0-9a-fA-F]{3}){1,2}'
        controle(valeur, motif, f'theme.{cle}')
    return resultat


def catalogue(site):
    brut = site['catalogue']
    cle = r'[a-z]+(-[a-z]+)*'
    paires = {}
    for champ in ('categories', 'finitions'):
        if not brut.get(champ):
            raise Erreur(f'catalogue.{champ} : au moins une entrée.')
        paires[champ] = {controle(k, cle, f'catalogue.{champ}'): libelle(v, f'catalogue.{champ}')
                         for k, v in brut[champ].items()}
    guide = brut.get('categorie_guide', '')
    if guide and guide not in paires['categories']:
        raise Erreur('catalogue.categorie_guide : catégorie inconnue.')
    return {**paires, 'matiere': libelle(brut['matiere'], 'catalogue.matiere'), 'guide': guide}


def objet_js(paires):
    return ', '.join(f"{k if '-' not in k else repr(k)}: '{v}'" for k, v in paires.items())


def bloc_categories(c):
    return (f"export const CATEGORIES = {{\n  {objet_js(c['categories'])},\n}};\n"
            "// Matière commune à tous les articles : seule la finition (champ « material ») varie.\n"
            f"export const MATERIAL = '{c['matiere']}';\n"
            f"export const FINISHES = {{ {objet_js(c['finitions'])} }};")


def regles(chemin, v, t, c, e=ENTETE_DEFAUT):
    """Remplacements d'un fichier : (généraux, obligatoires)."""
    generales = {
        'contact@maboutique.example': v['contact'],
        'maboutique.example': v['domaine'],
        'maboutique-site': v['depot'],
        'MABOUTIQUE': v['IDENTIFIANT'],
        'Maboutique': v['nom'],
        'maboutique': v['identifiant'],
        'Éditeur Exemple': v['editeur'],
        '00000 Ville': v['ville'],
        '192.168.1.10': v['ip_locale'],
    }
    obligatoires = {}
    couleurs = ORIGINE['theme']
    if chemin == 'public/style.css':
        for variable, cle in (('bg', 'fond'), ('card', 'carte'), ('fg', 'texte'), ('muted', 'attenue'),
                              ('accent', 'accent'), ('gold', 'or'), ('line', 'ligne')):
            obligatoires[f'--{variable}:{couleurs[cle]};'] = f'--{variable}:{t[cle]};'
        for cle in ('surface', 'bordure_champ', 'police_titres'):
            obligatoires[couleurs[cle]] = t[cle]
    elif chemin.startswith('public/art-'):
        generales[couleurs['or']] = t['or']
        generales[couleurs['surface']] = t['surface']
    elif chemin == 'public/layout.js':
        marque = "el('span', { className: 'brand-name', textContent: "
        obligatoires[f"{marque}'Maboutique' }})"] = f"{marque}'{v['enseigne']}' }})"
        obligatoires[ligne_entete(ENTETE_DEFAUT)] = ligne_entete(e)
    elif chemin == 'check.sh':
        obligatoires['autre-site'] = v['autres_sites']
        obligatoires['selecteur-dkim'] = v['dkim']
    elif chemin == 'src/shop.js':
        obligatoires[bloc_categories(ORIGINE)] = bloc_categories(c)
    elif chemin == 'public/shop.js':
        obligatoires[f"p.category !== '{ORIGINE['guide']}'"] = f"p.category !== '{c['guide']}'"
    elif chemin == 'test/app.test.js':
        # Les clés du noyau sont gardées si le modèle les a, sinon la première les remplace.
        categorie = 'nouveautes' if 'nouveautes' in c['categories'] else next(iter(c['categories']))
        finition = 'standard' if 'standard' in c['finitions'] else next(iter(c['finitions']))
        obligatoires["'nouveautes'"] = f"'{categorie}'"
        obligatoires['category=nouveautes'] = f'category={categorie}'
        obligatoires["material: 'standard'"] = f"material: '{finition}'"
    return generales, obligatoires


def remplacer(texte, chemin, generales, obligatoires):
    table = {**generales, **obligatoires}
    trouves = set()

    def valeur(m):
        trouves.add(m.group(0))
        return table[m.group(0)]

    # Un seul passage, le plus long d'abord : une valeur insérée n'est jamais remplacée à son tour.
    motif = '|'.join(re.escape(k) for k in sorted(table, key=len, reverse=True))
    resultat = re.sub(motif, valeur, texte)
    absents = set(obligatoires) - trouves
    if absents:
        raise Erreur(f'{chemin} : repère introuvable : ' + ' | '.join(sorted(absents))[:200])
    return resultat


def developper(texte, v, chemin):
    def valeur(m):
        if m.group(1) not in v:
            raise Erreur(f'{chemin} : variable inconnue @@{m.group(1)}@@')
        return v[m.group(1)]

    return re.sub(r'@@(\w+)@@', valeur, texte)


def fichiers(dossier):
    return {f.relative_to(dossier).as_posix(): f for f in sorted(dossier.rglob('*')) if f.is_file()} \
        if dossier.is_dir() else {}


def lire(fichier):
    return fichier.read_text(encoding='utf-8').replace('\r\n', '\n')


def est_texte(chemin):
    return Path(chemin).suffix in TEXTES and not chemin.startswith('public/vendor/')


def visuel(lettre, t, taille):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {taille} {taille}" width="{taille}" height="{taille}">\n'
            f'  <rect width="{taille}" height="{taille}" fill="{t["surface"]}"/>\n'
            f'  <text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="Georgia, serif" '
            f'font-size="{taille // 2}" fill="{t["or"]}">{lettre}</text>\n</svg>\n')


def pages_blocs(site):
    try:
        return blocs.valider(site.get('pages', {}))
    except blocs.Invalide as e:
        raise Erreur(str(e)) from e


def effets_elements(site):
    """Animations réglées élément par élément (voir extensions/effets.js)."""
    try:
        return blocs.valider_effets(site.get('effets', {}))
    except blocs.Invalide as e:
        raise Erreur(str(e)) from e


def pages_ajoutees(site, noyau):
    existantes = {c[len('public/'):-len('.html')] for c in noyau if c.startswith('public/') and c.endswith('.html')}
    try:
        liste = blocs.valider_pages_ajoutees(site.get('pages_ajoutees', []), existantes)
    except blocs.Invalide as e:
        raise Erreur(str(e)) from e
    return [{**p, 'titre': libelle(p['titre'], 'pages_ajoutees.titre')} for p in liste]


def page_vide(titre):
    return Memoire('<!doctype html>\n<html lang="fr"><head><meta charset="utf-8">'
                   '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
                   f'<title>{titre} – Maboutique</title><link rel="stylesheet" href="/style.css"></head>\n'
                   f'<body><main class="page page-libre">\n<h1>{titre}</h1>\n'
                   '</main><script src="/layout.js" type="module"></script></body></html>\n')


def styles_elements(site):
    try:
        return blocs.valider_styles(site.get('styles', {}))
    except blocs.Invalide as e:
        raise Erreur(str(e)) from e


def reglages_boutique(site):
    try:
        return boutique.valider(site.get('boutique', {}))
    except boutique.Invalide as e:
        raise Erreur(str(e)) from e


def reglages_serveur(site):
    try:
        return serveur.reglages(site)
    except serveur.Invalide as e:
        raise Erreur(str(e)) from e


def ajouter_env(sortie, v, valeurs):
    """Écrit le .env du site quand des variables ont été saisies pour le modèle."""
    if valeurs and '.env.example' in sortie:
        sortie['.env'] = serveur.fichier_env(sortie['.env.example'].decode('utf-8'), valeurs, v).encode('utf-8')


def construire(nom_modele, brouillon=None, ajouts=None, annoter=False, plans=None):
    """Retourne le modèle et le contenu de chaque fichier à produire.

    annoter : pour l'aperçu, chaque élément de page porte son chemin (voir disposition.py).
    plans : si fourni, reçoit la liste des blocs de chaque page (voir blocs.py).
    """
    dossier, site = charger(nom_modele, brouillon)
    v, t, c = variables(site), theme(site), catalogue(site)
    reference = site.get('reference') is True
    textes = site.get('textes', {})
    propres = fichiers(dossier / 'fichiers')
    for chemin, contenu in (ajouts or {}).items():
        if contenu is None:  # Fichier retiré dans le brouillon.
            propres.pop(chemin, None)
        else:
            propres[chemin] = Memoire(contenu)
    noyau = fichiers(NOYAU)
    if not noyau:
        raise Erreur('noyau/ est vide.')
    for chemin in site.get('exclure', []):
        if noyau.pop(chemin, None) is None:
            raise Erreur(f'exclure : fichier absent du noyau : {chemin}')

    visuels = {f'public/art-{k}.svg' for k in c['categories']}
    for chemin in list(noyau):
        if chemin.startswith('public/art-') and chemin not in visuels:
            del noyau[chemin]

    inconnus = set(textes) - set(noyau)
    if inconnus:
        raise Erreur(f'textes : fichiers absents du noyau : {", ".join(sorted(inconnus))}')

    sortie = {}
    habillage = charger_theme(site.get('modele_theme', THEME_DEFAUT))
    mouvement = animations(site)
    effets = '' if mouvement == 'aucune' else lire(RACINE / 'animations' / f'{mouvement}.css').strip()
    image = next((f'public/banniere.{x}' for x in BANNIERES
                  if f'public/banniere.{x}' in propres or f'public/banniere.{x}' in noyau), None)
    fond = ''
    illustration = None
    if not image and habillage['fond']:
        illustration = 'banniere-theme.svg'
    if image or illustration:
        fond = f':root {{ --banniere:url(/{image[7:] if image else illustration}); }}'
        # Les thèmes « plein », « côté » et « dessous » placent eux-mêmes l'image.
        if image and habillage['banniere'] == 'haut':
            voile = 'color-mix(in srgb, var(--surface) 72%, transparent)'
            fond += (f'\n.hero {{ background-image:linear-gradient({voile}, {voile}), var(--banniere); '
                     'background-size:cover; background-position:center; }')
    css = '\n\n'.join(x for x in (habillage['css'], fond, effets, css_valide(site.get('css', ''))) if x)
    annonces = promo(site)
    disposition_entete = entete(site)
    reglages = mise_en_page(site)
    pub = publicite(site)
    compositions = pages_blocs(site)
    animes = effets_elements(site)
    styles = styles_elements(site)
    ajoutees = pages_ajoutees(site, noyau)
    for p in ajoutees:
        noyau[f'public/{p["slug"]}.html'] = page_vide(p['titre'])
    infra = reglages_serveur(site)
    vente = reglages_boutique(site)
    legales = mentions(site)
    for chemin, source in {**noyau, **propres}.items():
        if not est_texte(chemin):
            sortie[chemin] = source.read_bytes()
            continue
        if chemin in propres:
            if chemin in textes:
                raise Erreur(f'{chemin} : remplacé par un fichier du modèle et par « textes ».')
            contenu = developper(lire(source), v, chemin)
        else:
            generales, obligatoires = regles(chemin, v, t, c, disposition_entete)
            if chemin == 'public/layout.js' and ajoutees:
                liens = [[f'/{p["slug"]}.html', p['titre']] for p in ajoutees if p['menu']]
                obligatoires[LIENS_AJOUTES] = LIENS_AJOUTES.replace('[]', json.dumps(liens, ensure_ascii=False))
            elif chemin == 'nginx/vitrine.conf' and ajoutees:
                obligatoires['|mentions-legales)'] = '|mentions-legales|' + '|'.join(p['slug'] for p in ajoutees) + ')'
            obligatoires.update(boutique.remplacements(chemin, vente))
            for ancien, nouveau in textes.get(chemin, {}).items():
                obligatoires[ancien] = developper(nouveau, v, chemin)
            contenu = remplacer(lire(source), chemin, generales, obligatoires)
        if chemin == 'public/style.css' and css:
            contenu += f'\n/* Thème et styles propres au site */\n{css}\n'
        elif chemin.startswith('public/') and chemin.endswith('.html'):
            page = chemin[len('public/'):-len('.html')]
            if page in EMPLACEMENTS and page not in pub['emplacements']:
                contenu = re.sub(r'[ \t]*<aside class="ad" hidden></aside>\r?\n?', '', contenu)
            if pub['editeur']:
                contenu = contenu.replace(
                    '</head>', f'<meta name="google-adsense-account" content="ca-{pub["editeur"]}">\n</head>', 1)
            contenu = disposition.appliquer(contenu, reglages.get(chemin, {}), annoter)
            if '<main' in contenu:
                liste = compositions.get(chemin)
                if plans is not None:
                    plans[chemin] = liste or blocs.plan(contenu)
                if liste:
                    contenu = blocs.composer(contenu, liste, annoter)
                elif annoter or chemin in animes or chemin in styles:
                    contenu = blocs.marquer(contenu, blocs.plan(contenu), annoter)
            contenu = habiller_promo(contenu, chemin, annonces)
            # Après les autres feuilles : « * » puis la page.
            for cle, feuille in (('*', 'styles.css'), (chemin, f'styles-{page}.css')):
                if cle in styles:
                    contenu = contenu.replace('</head>', f'<link rel="stylesheet" href="/{feuille}">\n</head>', 1)
                    sortie[f'public/{feuille}'] = blocs.css_styles(styles[cle], annoter).encode('utf-8')
            if animes:
                contenu = contenu.replace('</body>', '<script src="/effets.js" defer></script>\n</body>', 1)
        try:
            contenu = serveur.appliquer(chemin, boutique.appliquer(chemin, contenu, vente), infra, v)
        except serveur.Invalide as e:
            raise Erreur(str(e)) from e
        sortie[chemin] = completer_mentions(chemin, contenu, v, legales).encode('utf-8')

    for chemin, contenu in serveur.fichiers_ajoutes(infra, v).items():
        sortie[chemin] = contenu.encode('utf-8')
    if compositions or annoter:
        for nom in ('blocs.js', 'blocs.css'):
            sortie[f'public/{nom}'] = lire(RACINE / 'extensions' / nom).encode('utf-8')
    if animes:
        moteur = lire(RACINE / 'extensions' / 'effets.js')
        sortie['public/effets.js'] = f'const EFFETS = {json.dumps(animes)};\n{moteur}'.encode('utf-8')
    if illustration:
        sortie[f'public/{illustration}'] = habillage['fond'].read_bytes()
    if pub['editeur']:
        sortie['public/ads.txt'] = f'google.com, {pub["editeur"]}, DIRECT, f08c47fec0942fa0\n'.encode('utf-8')

    for categorie, titre in c['categories'].items():
        sortie.setdefault(f'public/art-{categorie}.svg', visuel(titre[0].upper(), t, 400).encode('utf-8'))
    if not reference and 'public/logo.svg' not in propres:
        sortie['public/logo.svg'] = visuel(v['nom'][0].upper(), t, 64).encode('utf-8')
    return site, v, sortie


def empreinte(contenu):
    return hashlib.sha256(contenu.replace(b'\r\n', b'\n')).hexdigest()


def ecrire(identifiant, sortie, forcer):
    """Ne réécrit que les fichiers générés ; le suivi est gardé hors du projet produit."""
    cible = SORTIES / identifiant
    suivi = SORTIES / '.suivi' / f'{identifiant}.json'
    anciens = json.loads(suivi.read_text(encoding='utf-8')) if suivi.is_file() else {}
    conflits = []
    for chemin in set(sortie) | set(anciens):
        fichier = cible / chemin
        if not fichier.is_file():
            continue
        actuel = empreinte(fichier.read_bytes())
        if actuel != anciens.get(chemin) and (chemin not in sortie or actuel != empreinte(sortie[chemin])):
            conflits.append(chemin)
    if conflits and not forcer:
        raise Erreur('Fichiers modifiés à la main (--forcer pour les écraser) : ' + ', '.join(sorted(conflits)))

    for chemin in set(anciens) - set(sortie):
        (cible / chemin).unlink(missing_ok=True)
    for chemin, contenu in sortie.items():
        fichier = cible / chemin
        fichier.parent.mkdir(parents=True, exist_ok=True)
        fichier.write_bytes(contenu)
        if chemin in EXECUTABLES:
            fichier.chmod(0o755)
    suivi.parent.mkdir(parents=True, exist_ok=True)
    suivi.write_text(json.dumps({k: empreinte(x) for k, x in sorted(sortie.items())}, indent=1), encoding='utf-8')
    return cible


def restes(site, sortie):
    mots = site.get('mots_interdits', [])
    if not mots:
        return []
    motif = re.compile('|'.join(map(re.escape, mots)), re.IGNORECASE)
    trouves = []
    for chemin, contenu in sorted(sortie.items()):
        if chemin == '.env' or chemin.startswith(('test/', 'public/vendor/')) or not est_texte(chemin):
            continue
        for numero, ligne in enumerate(contenu.decode('utf-8').splitlines(), 1):
            if motif.search(ligne):
                trouves.append(f'{chemin}:{numero}')
    return trouves


def generer(args):
    site, v, sortie = construire(args.modele)
    ajouter_env(sortie, v, {**vendeur(site, v), **serveur.valeurs(args.modele)})
    cible = ecrire(v['identifiant'], sortie, args.forcer)
    print(f'{len(sortie)} fichiers dans {cible}')
    trouves = restes(site, sortie)
    if trouves:
        print(f'Attention, {len(trouves)} ligne(s) avec un mot interdit :\n  ' + '\n  '.join(trouves))


def verifier(_):
    """Chaque modèle doit se construire ; le modèle de référence doit redonner le noyau."""
    echecs = 0
    for dossier in sorted(p for p in MODELES.iterdir() if (p / 'site.json').is_file()):
        try:
            site, _v, sortie = construire(dossier.name)
            if site.get('reference') is True:
                noyau = fichiers(NOYAU)
                ecarts = [c for c in sorted(set(noyau) | set(sortie))
                          if c not in noyau or c not in sortie or empreinte(noyau[c].read_bytes()) != empreinte(sortie[c])]
                if ecarts:
                    raise Erreur('écart avec le noyau : ' + ', '.join(ecarts))
            print(f'OK     {dossier.name} ({len(sortie)} fichiers, {len(restes(site, sortie))} reste(s))')
        except Erreur as e:
            echecs += 1
            print(f'ECHEC  {dossier.name} : {e}')
    for nom in themes():
        try:
            base = charger('base')[1]
            base.pop('reference', None)
            construire('base', {**base, 'modele_theme': nom})
            print(f'OK     thème {nom}')
        except Erreur as e:
            echecs += 1
            print(f'ECHEC  thème {nom} : {e}')
    return 1 if echecs else 0


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commandes = parser.add_subparsers(dest='commande', required=True)
    g = commandes.add_parser('generer')
    g.add_argument('modele')
    g.add_argument('--forcer', action='store_true', help='écraser les fichiers modifiés à la main')
    g.set_defaults(action=generer)
    commandes.add_parser('verifier').set_defaults(action=verifier)
    args = parser.parse_args()
    try:
        return args.action(args)
    except (Erreur, json.JSONDecodeError, KeyError) as e:
        print(f'Erreur : {e}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())

"""Pages composées de blocs : catalogue des types, contrôle et rendu HTML.

Une page non listée dans « pages » reste celle du noyau. Une page listée est reconstruite à partir
de ses blocs ; « origine » désigne un élément de la page de base, repéré par sa clé.
"""
import re
from html import escape, unescape

import disposition

NOM_ID = re.compile(r'[a-z0-9-]{1,30}')
NOM_IMAGE = re.compile(r'bloc-[a-z0-9]{1,30}\.(jpg|png|webp)')
LIEN = re.compile(r'(/(?!/)[\w\-./?=&%#]*|https://[^\s"\'<>]+|mailto:[\w.+-]+@[\w.-]+)')
MAX_BLOCS = 60
MAX_ELEMENTS = 24
MAX_EFFETS = 200
MAX_PAGES = 20
SLUG = re.compile(r'[a-z0-9]+(-[a-z0-9]+)*')
EFFETS = {
    'type': ('aucune', 'fondu', 'monter', 'descendre', 'gauche', 'droite', 'zoom-avant', 'zoom-arriere', 'rotation',
             'bascule', 'retournement', 'flou', 'rebond', 'pulsation', 'flottement', 'balancement', 'secousse',
             'brillance', 'arc-en-ciel', 'ombre'),
    'declencheur': ('apparition', 'chargement', 'survol', 'clic'),
    'courbe': ('ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'rebond'),
}
# Sélecteurs produits par l'aperçu : identifiants, classes, balises et rang.
SELECTEUR = re.compile(r'[A-Za-z0-9_\-.#> ()\[\]="*:]{1,300}')


def champ(cle, nom, type_, defaut='', **options):
    return {'cle': cle, 'nom': nom, 'type': type_, 'defaut': defaut, **options}


def choix(cle, nom, valeurs, **options):
    return champ(cle, nom, 'choix', next(iter(valeurs)), choix=valeurs, **options)


TITRE = champ('titre', 'Titre', 'texte', 'Nouveau titre')
TEXTE = champ('texte', 'Texte', 'long', 'Écrivez votre texte ici.')
BOUTON = champ('bouton', 'Bouton', 'texte', '')
CIBLE = champ('lien', 'Lien du bouton', 'lien', '/catalogue.html')
COLONNES = choix('colonnes', 'Colonnes', {'auto': 'Auto', '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6'})
FORME = choix('forme', 'Forme des images', {'carree': 'Carrée', 'portrait': 'Portrait', 'paysage': 'Paysage', 'ronde': 'Ronde'})

# Réglages communs à tous les blocs.
STYLE = [
    choix('largeur', 'Largeur', {'pleine': 'Pleine', 'deux-tiers': '2/3', 'moitie': '1/2', 'tiers': '1/3', 'etroite': 'Étroite'}),
    choix('espace', 'Espace autour', {'normal': 'Normal', 'aucun': 'Aucun', 'grand': 'Grand'}),
    choix('fond', 'Fond', {'aucun': 'Aucun', 'carte': 'Carte', 'surface': 'Teinté', 'accent': 'Couleur des boutons', 'sombre': 'Sombre'}),
    choix('alignement', 'Alignement', {'theme': 'Thème', 'gauche': 'Gauche', 'centre': 'Centre', 'droite': 'Droite'}),
]

TYPES = {
    'produits': {'nom': 'Produits', 'icone': '🛍', 'aide': 'Sélection, collection ou nouveautés', 'champs': [
        champ('titre', 'Titre', 'texte', 'Notre sélection'),
        champ('categorie', 'Catégorie affichée', 'categorie'),
        choix('tri', 'Ordre', {'new': 'Nouveautés', 'price-asc': 'Prix croissant', 'price-desc': 'Prix décroissant'}),
        champ('nombre', 'Nombre d’articles', 'nombre', 8, min=1, max=48),
        choix('disposition', 'Disposition', {'grille': 'Grille', 'carrousel': 'Carrousel', 'liste': 'Liste'}),
        COLONNES,
        choix('taille', 'Taille des articles', {'moyenne': 'Moyenne', 'petite': 'Petite', 'grande': 'Grande'}),
        FORME,
        choix('carte', 'Style des articles', {'theme': 'Thème', 'encadre': 'Encadré', 'ombre': 'Ombre', 'nu': 'Épuré'}),
        choix('survol', 'Au survol', {'theme': 'Thème', 'zoom': 'Zoom', 'soulever': 'Soulever', 'pivoter': 'Pivoter'}),
        champ('voir', 'Lien « Voir tout »', 'texte'),
    ]},
    'banniere': {'nom': 'Bannière', 'icone': '🖼', 'aide': 'Grande image avec titre et bouton', 'champs': [
        champ('surtitre', 'Sur-titre', 'texte'), TITRE, TEXTE, champ('bouton', 'Bouton', 'texte', 'Découvrir'), CIBLE,
        champ('image', 'Image de fond', 'image'),
        choix('hauteur', 'Hauteur', {'moyenne': 'Moyenne', 'petite': 'Petite', 'grande': 'Grande', 'ecran': 'Plein écran'}),
    ]},
    'categories': {'nom': 'Catégories', 'icone': '🗂', 'aide': 'Tuiles menant aux catégories', 'champs': [
        champ('titre', 'Titre', 'texte', 'Nos catégories'), COLONNES, FORME,
    ]},
    'texte': {'nom': 'Texte', 'icone': '📝', 'aide': 'Titre et paragraphes', 'champs': [TITRE, TEXTE, BOUTON, CIBLE]},
    'image-texte': {'nom': 'Image et texte', 'icone': '🪟', 'aide': 'Image à côté d’un texte', 'champs': [
        champ('image', 'Image', 'image'), TITRE, TEXTE, BOUTON, CIBLE,
        choix('cote', 'Image à', {'gauche': 'Gauche', 'droite': 'Droite'}),
    ]},
    'cartes': {'nom': 'Avantages', 'icone': '✨', 'aide': 'Livraison, paiement, garanties…', 'champs': [
        champ('titre', 'Titre', 'texte'), COLONNES,
        champ('elements', 'Cartes', 'liste', [
            {'titre': 'Livraison soignée', 'texte': 'Expédition rapide et suivie.'},
            {'titre': 'Paiement sécurisé', 'texte': 'Carte bancaire via Stripe.'},
            {'titre': 'Service client', 'texte': 'Une réponse sous 48 h.'}]),
    ]},
    'faq': {'nom': 'Questions fréquentes', 'icone': '❓', 'aide': 'Questions dépliantes', 'champs': [
        champ('titre', 'Titre', 'texte', 'Questions fréquentes'),
        champ('elements', 'Questions', 'liste', [{'titre': 'Quels sont les délais ?', 'texte': 'Précisez ici vos délais.'}]),
    ]},
    'temoignages': {'nom': 'Avis clients', 'icone': '💬', 'aide': 'Citations de clients', 'champs': [
        champ('titre', 'Titre', 'texte', 'Ils en parlent'), COLONNES,
        champ('elements', 'Avis', 'liste', [{'titre': 'Prénom', 'texte': 'Saisissez ici un avis réel.'}]),
    ]},
    'galerie': {'nom': 'Galerie', 'icone': '🏞', 'aide': 'Plusieurs images', 'champs': [
        champ('titre', 'Titre', 'texte'), COLONNES, FORME, champ('elements', 'Images', 'images', []),
    ]},
    'bouton': {'nom': 'Bouton', 'icone': '🔘', 'aide': 'Appel à l’action', 'champs': [
        champ('bouton', 'Texte du bouton', 'texte', 'Découvrir'), CIBLE,
    ]},
    'publicite': {'nom': 'Publicité', 'icone': '📣', 'aide': 'Emplacement publicitaire réservé', 'champs': [
        choix('format', 'Format', {'bandeau': 'Bandeau', 'rectangle': 'Rectangle', 'colonne': 'Colonne haute'}),
    ]},
    'espace': {'nom': 'Espace vide', 'icone': '↕', 'aide': 'Aérer ou compléter une ligne', 'champs': [
        choix('hauteur', 'Hauteur', {'moyenne': 'Moyenne', 'petite': 'Petite', 'grande': 'Grande'}),
    ]},
    'origine': {'nom': 'Élément de la page', 'icone': '📄', 'aide': '', 'champs': []},
}


class Invalide(ValueError):
    pass


def defauts(type_):
    return {c['cle']: c['defaut'] for c in TYPES[type_]['champs']}


def texte_propre(valeur, limite=2000):
    if not isinstance(valeur, str):
        raise Invalide('Bloc : texte attendu.')
    return valeur[:limite]


def valeur_champ(c, valeur):
    if c['type'] in ('texte', 'long', 'categorie'):
        return texte_propre(valeur, 200 if c['type'] != 'long' else 4000)
    if c['type'] == 'choix':
        if valeur not in c['choix']:
            raise Invalide(f'Bloc : valeur refusée pour « {c["nom"]} ».')
    elif c['type'] == 'nombre':
        if not isinstance(valeur, int) or not c['min'] <= valeur <= c['max']:
            raise Invalide(f'Bloc : « {c["nom"]} » entre {c["min"]} et {c["max"]}.')
    elif c['type'] == 'lien':
        if valeur and not (isinstance(valeur, str) and LIEN.fullmatch(valeur)):
            raise Invalide(f'Bloc : lien refusé ({valeur!r}). Exemple : /catalogue.html')
    elif c['type'] == 'image':
        if valeur and not (isinstance(valeur, str) and NOM_IMAGE.fullmatch(valeur)):
            raise Invalide('Bloc : image refusée.')
    else:
        if not isinstance(valeur, list) or len(valeur) > MAX_ELEMENTS:
            raise Invalide(f'Bloc : {MAX_ELEMENTS} éléments au plus.')
        if c['type'] == 'images':
            return [valeur_champ({**c, 'type': 'image'}, x) for x in valeur]
        return [{'titre': texte_propre(x.get('titre', ''), 200), 'texte': texte_propre(x.get('texte', ''), 2000)}
                for x in valeur if isinstance(x, dict)]
    return valeur


def valider(pages):
    """Retourne une copie contrôlée et complétée de « pages »."""
    if not isinstance(pages, dict):
        raise Invalide('pages : structure invalide.')
    resultat = {}
    for chemin, liste in pages.items():
        if not re.fullmatch(r'public/[\w-]+\.html', chemin) or not isinstance(liste, list) or len(liste) > MAX_BLOCS:
            raise Invalide(f'pages : entrée invalide ({chemin}).')
        vus, propre = set(), []
        for bloc in liste:
            if not isinstance(bloc, dict) or bloc.get('type') not in TYPES:
                raise Invalide('pages : type de bloc inconnu.')
            identifiant = bloc.get('id', '')
            if not isinstance(identifiant, str) or not NOM_ID.fullmatch(identifiant) or identifiant in vus:
                raise Invalide('pages : identifiant de bloc invalide ou en double.')
            vus.add(identifiant)
            champs = TYPES[bloc['type']]['champs'] + STYLE
            sortie = {'id': identifiant, 'type': bloc['type']}
            if bloc['type'] == 'origine':
                sortie['cle'] = texte_propre(bloc.get('cle', ''), 80)
            if bloc.get('masque') is True:
                sortie['masque'] = True
            for c in champs:
                sortie[c['cle']] = valeur_champ(c, bloc.get(c['cle'], c['defaut']))
            propre.append(sortie)
        resultat[chemin] = propre
    return resultat


def valider_effets(effets):
    """Animations par élément : {page ou « * »: [réglages]}."""
    if not isinstance(effets, dict):
        raise Invalide('effets : structure invalide.')
    resultat = {}
    for page, liste in effets.items():
        if not (page == '*' or re.fullmatch(r'public/[\w-]+\.html', page)) or not isinstance(liste, list):
            raise Invalide(f'effets : entrée invalide ({page}).')
        if len(liste) > MAX_EFFETS:
            raise Invalide(f'effets : {MAX_EFFETS} animations au plus par page.')
        propre = []
        for e in liste:
            if not isinstance(e, dict) or not isinstance(e.get('cible'), str) or not SELECTEUR.fullmatch(e['cible']):
                raise Invalide('effets : élément visé invalide.')
            sortie = {'cible': e['cible']}
            for cle, valeurs in EFFETS.items():
                sortie[cle] = e.get(cle, valeurs[0])
                if sortie[cle] not in valeurs:
                    raise Invalide(f'effets : {cle} refusé.')
            for cle, defaut, mini, maxi in (('duree', 1, 0.1, 30), ('delai', 0, 0, 30), ('decalage', 0, 0, 5),
                                            ('repetition', 1, 0, 100)):
                valeur = e.get(cle, defaut)
                if isinstance(valeur, bool) or not isinstance(valeur, (int, float)) or not mini <= valeur <= maxi:
                    raise Invalide(f'effets : « {cle} » entre {mini} et {maxi}.')
                sortie[cle] = valeur
            propre.append(sortie)
        if propre:
            resultat[page] = propre
    return resultat


COULEUR = re.compile(r'#[0-9a-fA-F]{6}')
# Propriétés numériques : (propriété CSS, minimum, maximum, unité).
MESURES = {
    'taille': ('font-size', 8, 120, 'px'), 'marge': ('margin', 0, 200, 'px'), 'interieur': ('padding', 0, 200, 'px'),
    'arrondi': ('border-radius', 0, 200, 'px'), 'bordure': ('border-width', 0, 20, 'px'),
    'largeur': ('width', 5, 100, '%'), 'opacite': ('opacity', 0, 100, '%'),
}
LISTES = {
    'police': {'titres': 'font-family:var(--serif)', 'serif': 'font-family:Georgia,serif',
               'sans': 'font-family:system-ui,sans-serif', 'mono': 'font-family:ui-monospace,monospace'},
    'graisse': {'fin': 'font-weight:300', 'normal': 'font-weight:400', 'gras': 'font-weight:700'},
    'casse': {'normale': 'text-transform:none', 'majuscules': 'text-transform:uppercase'},
    'alignement': {'gauche': 'text-align:left', 'centre': 'text-align:center', 'droite': 'text-align:right'},
    'ombre': {'aucune': 'box-shadow:none', 'legere': 'box-shadow:0 2px 10px rgba(0,0,0,.12)',
              'forte': 'box-shadow:0 12px 34px rgba(0,0,0,.3)'},
    'visibilite': {'masque': 'display:none', 'mobile': 'display:none', 'ordinateur': 'display:none'},
}
TEINTES = {'couleur': 'color', 'fond': 'background', 'couleur_bordure': 'border-color'}
ECRANS = {'mobile': '(max-width:640px)', 'ordinateur': '(min-width:641px)'}


def valider_styles(styles):
    """Apparence par élément : {page ou « * »: [réglages]}."""
    if not isinstance(styles, dict):
        raise Invalide('styles : structure invalide.')
    resultat = {}
    for page, liste in styles.items():
        if not (page == '*' or re.fullmatch(r'public/[\w-]+\.html', page)) or not isinstance(liste, list):
            raise Invalide(f'styles : entrée invalide ({page}).')
        if len(liste) > MAX_EFFETS:
            raise Invalide(f'styles : {MAX_EFFETS} éléments au plus par page.')
        propre = []
        for s in liste:
            if not isinstance(s, dict) or not isinstance(s.get('cible'), str) or not SELECTEUR.fullmatch(s['cible']):
                raise Invalide('styles : élément visé invalide.')
            sortie = {'cible': s['cible']}
            if isinstance(s.get('nom'), str):
                sortie['nom'] = s['nom'][:120]
            for cle in TEINTES:
                if cle in s:
                    if not isinstance(s[cle], str) or not COULEUR.fullmatch(s[cle]):
                        raise Invalide(f'styles : couleur refusée ({cle}).')
                    sortie[cle] = s[cle]
            for cle, (_propriete, mini, maxi, _unite) in MESURES.items():
                if cle in s:
                    valeur = s[cle]
                    if isinstance(valeur, bool) or not isinstance(valeur, (int, float)) or not mini <= valeur <= maxi:
                        raise Invalide(f'styles : « {cle} » entre {mini} et {maxi}.')
                    sortie[cle] = valeur
            for cle, valeurs in LISTES.items():
                if cle in s:
                    if s[cle] not in valeurs:
                        raise Invalide(f'styles : {cle} refusé.')
                    sortie[cle] = s[cle]
            if len(sortie) > (2 if 'nom' in sortie else 1):
                propre.append(sortie)
        if propre:
            resultat[page] = propre
    return resultat


def css_styles(liste, annoter=False):
    """Feuille de style des réglages ; « !important » pour l'emporter sur le thème."""
    regles = []
    for s in liste:
        declarations = [f'{TEINTES[k]}:{s[k]}' for k in TEINTES if k in s]
        declarations += [f'{p}:{s[k] / 100 if k == "opacite" else f"{s[k]}{u}"}'
                         for k, (p, _mini, _maxi, u) in MESURES.items() if k in s]
        declarations += [LISTES[k][s[k]] for k in LISTES if k in s and k != 'visibilite']
        if 'bordure' in s:
            declarations.append('border-style:solid')
        if 'largeur' in s:
            declarations.append('max-width:100%')
        if declarations:
            regles.append(f'{s["cible"]} {{ {"".join(f"{d} !important;" for d in declarations)} }}')
        visibilite = s.get('visibilite')
        if visibilite:
            # L'aperçu laisse l'élément visible, estompé, pour pouvoir le reprendre.
            masque = 'opacity:.3 !important; outline:2px dashed #999' if annoter else 'display:none !important'
            regle = f'{s["cible"]} {{ {masque}; }}'
            regles.append(f'@media {ECRANS[visibilite]} {{ {regle} }}' if visibilite in ECRANS else regle)
    return '\n'.join(regles) + '\n'


def valider_pages_ajoutees(liste, existantes):
    """Pages créées par l'utilisateur : [{slug, titre, menu}]."""
    if not isinstance(liste, list) or len(liste) > MAX_PAGES:
        raise Invalide(f'pages_ajoutees : {MAX_PAGES} pages au plus.')
    resultat, vues = [], set(existantes) | {'api'}
    for p in liste:
        slug = p.get('slug') if isinstance(p, dict) else None
        if not isinstance(slug, str) or len(slug) > 40 or not SLUG.fullmatch(slug):
            raise Invalide('pages_ajoutees : adresse invalide (lettres minuscules, chiffres et tirets).')
        if slug in vues:
            raise Invalide(f'pages_ajoutees : l’adresse « {slug} » est déjà prise.')
        vues.add(slug)
        resultat.append({'slug': slug, 'titre': p.get('titre'), 'menu': p.get('menu') is not False})
    return resultat


def enfants(contenu):
    racine = disposition.Arbre(contenu).racine
    if not racine:
        return None, []
    return racine, list(zip(disposition.cles(racine['enfants']), racine['enfants']))


def technique(noeud):
    return noeud['attrs'].get('id') == 'msg' or noeud['tag'] in ('script', 'template')


def texte_balise(html, balises='h1|h2|h3'):
    trouve = re.search(rf'<({balises})[^>]*>(.*?)</\1>', html, re.S)
    return unescape(re.sub(r'<[^>]+>', '', trouve[2])).strip() if trouve else ''


def plan(contenu):
    """Liste des blocs équivalant à la page telle qu'elle est, pour l'éditer."""
    _racine, liste = enfants(contenu)
    sortie = []
    for n, (cle, noeud) in enumerate(liste, 1):
        if technique(noeud):
            continue
        html = contenu[noeud['debut']:noeud['fin']]
        classes = (noeud['attrs'].get('class') or '').split()
        if 'id="featured"' in html:
            sortie.append({'id': f'o{n}', 'type': 'produits', **defauts('produits'),
                           'titre': texte_balise(html) or 'Notre sélection'})
        elif 'ad' in classes:
            sortie.append({'id': f'o{n}', 'type': 'publicite', **defauts('publicite')})
        else:
            nom = ('Bannière d’accueil' if 'hero' in classes else 'Présentation' if 'story' in classes
                   else texte_balise(html) or ('Formulaire' if noeud['tag'] == 'form' else 'Contenu de la page'))
            sortie.append({'id': f'o{n}', 'type': 'origine', 'cle': cle, 'nom': nom[:40]})
    for bloc in sortie:
        for c in STYLE:
            bloc.setdefault(c['cle'], c['defaut'])
    return sortie


def reference(annoter, champ_, index=None):
    """En aperçu seulement : relie un texte de la page au champ qui le contient."""
    if not annoter:
        return ''
    return f' data-champ="{champ_}"' + ('' if index is None else f' data-index="{index}"')


def rendre_contenu(b, annoter):
    def balise(nom, cle, classes='', attributs=''):
        valeur = b.get(cle, '')
        if not valeur:
            return ''
        classe = f' class="{classes}"' if classes else ''
        return f'<{nom}{classe}{attributs}{reference(annoter, cle)}>{escape(valeur)}</{nom}>'

    def paragraphes(cle='texte'):
        lignes = [x for x in b.get(cle, '').split('\n') if x.strip()]
        return ''.join(f'<p{reference(annoter, cle) if len(lignes) == 1 else ""}>{escape(x)}</p>' for x in lignes)

    def action():
        return balise('a', 'bouton', 'btn', f' href="{escape(b.get("lien") or "/catalogue.html")}"')

    def liste(rendu):
        return ''.join(rendu(x, i) for i, x in enumerate(b['elements']))

    def paire(x, i, titre):
        return (f'<{titre}{reference(annoter, "elements.titre", i)}>{escape(x["titre"])}</{titre}>')

    def image(nom):
        return f'<img src="/{escape(nom)}" alt="">' if nom else '<div class="image-vide"></div>'

    t = b['type']
    if t == 'produits':
        voir = ''
        if b['voir']:
            cible = f'/catalogue.html?category={b["categorie"]}' if b['categorie'] else '/catalogue.html'
            voir = f'<p class="voir"><a href="{escape(cible)}"{reference(annoter, "voir")}>{escape(b["voir"])}</a></p>'
        classes = ' '.join(f'{k}-{b[k]}' for k in ('disposition', 'taille', 'forme', 'carte', 'survol'))
        return (f'<section class="bloc-produits">{balise("h2", "titre")}<div class="grid col-{b["colonnes"]} {classes}" '
                f'data-produits data-nombre="{b["nombre"]}" data-categorie="{escape(b["categorie"])}" '
                f'data-tri="{b["tri"]}"></div>{voir}</section>')
    if t == 'banniere':
        fond = f'<img class="fond" src="/{escape(b["image"])}" alt="">' if b['image'] else ''
        return (f'<section class="hero bloc-banniere h-{b["hauteur"]}{" avec-image" if fond else ""}">{fond}'
                f'{balise("p", "surtitre", "overline")}{balise("h1", "titre")}{paragraphes()}{action()}</section>')
    if t == 'categories':
        return (f'<section>{balise("h2", "titre")}<div class="tuiles col-{b["colonnes"]} forme-{b["forme"]}" '
                'data-categories></div></section>')
    if t == 'texte':
        return f'<section class="bloc-texte">{balise("h2", "titre")}{paragraphes()}{action()}</section>'
    if t == 'image-texte':
        return (f'<section class="bloc-image-texte cote-{b["cote"]}">{image(b["image"])}'
                f'<div>{balise("h2", "titre")}{paragraphes()}{action()}</div></section>')
    if t == 'cartes':
        corps = liste(lambda x, i: f'<div class="carte-info">{paire(x, i, "h3")}'
                      f'<p{reference(annoter, "elements.texte", i)}>{escape(x["texte"])}</p></div>')
        return f'<section>{balise("h2", "titre")}<div class="rangee col-{b["colonnes"]}">{corps}</div></section>'
    if t == 'faq':
        corps = liste(lambda x, i: f'<details>{paire(x, i, "summary")}'
                      f'<p{reference(annoter, "elements.texte", i)}>{escape(x["texte"])}</p></details>')
        return f'<section class="bloc-faq">{balise("h2", "titre")}{corps}</section>'
    if t == 'temoignages':
        corps = liste(lambda x, i: f'<blockquote><p{reference(annoter, "elements.texte", i)}>{escape(x["texte"])}</p>'
                      f'{paire(x, i, "cite")}</blockquote>')
        return f'<section>{balise("h2", "titre")}<div class="rangee col-{b["colonnes"]}">{corps}</div></section>'
    if t == 'galerie':
        corps = ''.join(image(x) for x in b['elements']) or '<div class="image-vide"></div>'
        return (f'<section>{balise("h2", "titre")}<div class="galerie rangee col-{b["colonnes"]} forme-{b["forme"]}">'
                f'{corps}</div></section>')
    if t == 'bouton':
        return f'<p class="bloc-bouton">{action()}</p>'
    if t == 'publicite':
        return f'<aside class="ad format-{b["format"]}" hidden></aside>'
    return f'<div class="bloc-espace h-{b["hauteur"]}"></div>'


def classes_bloc(b, annoter):
    classes = ['bloc', f'b-{b["id"]}', f'l-{b["largeur"]}']
    classes += [f'{prefixe}-{b[cle]}' for prefixe, cle, neutre in (
        ('e', 'espace', 'normal'), ('f', 'fond', 'aucun'), ('t', 'alignement', 'theme'))
        if b[cle] != neutre]
    if b.get('masque'):
        classes.append('masque-apercu' if annoter else 'masque')
    return ' '.join(classes)


def composer(contenu, blocs, annoter=False):
    """Reconstruit le <main> de la page à partir de ses blocs."""
    racine, liste = enfants(contenu)
    if not racine:
        return contenu
    morceaux = {cle: contenu[n['debut']:n['fin']] for cle, n in liste}
    utilises = {b.get('cle') for b in blocs}
    corps = [morceaux[cle] for cle, n in liste if technique(n)]
    for b in blocs:
        if b['type'] == 'origine':
            html = morceaux.get(b['cle'])
            if html is None:
                continue
        else:
            html = rendre_contenu(b, annoter)
        repere = f' data-section="{b["id"]}" data-type="{b["type"]}"' if annoter else ''
        corps.append(f'<div class="{classes_bloc(b, annoter)}"{repere}>{html}</div>')
    # Les éléments du noyau absents de la liste (ajoutés par une mise à jour) sont gardés.
    for cle, n in liste:
        html = morceaux[cle]
        if not technique(n) and cle not in utilises and 'id="featured"' not in html and 'class="ad"' not in html:
            corps.append(f'<div class="bloc l-pleine">{html}</div>')
    ouverture = disposition.etiqueter(contenu[racine['debut']:racine['ouverture']], ['blocs'], '')
    page = f'{contenu[:racine["debut"]]}{ouverture}\n' + '\n'.join(corps) + f'\n</main>{contenu[racine["fin"]:]}'
    if 'id="featured"' not in page:
        page = page.replace(' data-page="home"', '')
    page = page.replace('</head>', '<link rel="stylesheet" href="/blocs.css"></head>', 1)
    return page.replace('</body>', '<script src="/blocs.js" type="module"></script></body>', 1)


def marquer(contenu, blocs, annoter=True):
    """Page non modifiée : donne à chaque section une classe stable, et ses repères en aperçu."""
    _racine, liste = enfants(contenu)
    cibles = [n for _cle, n in liste if not technique(n)]
    for noeud, b in reversed(list(zip(cibles, blocs))):
        attributs = f' data-section="{b["id"]}" data-type="{b["type"]}"' if annoter else ''
        balise = disposition.etiqueter(contenu[noeud['debut']:noeud['ouverture']], [f'b-{b["id"]}'], '')
        balise = re.sub(r'(\s*/?>)$', lambda m: f'{attributs}{m[1]}', balise)
        contenu = contenu[:noeud['debut']] + balise + contenu[noeud['ouverture']:]
    return contenu

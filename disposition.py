"""Mise en page d'une page HTML : ordre, alignement, ancrage et masquage des éléments de <main>.

Un élément est désigné par son chemin depuis <main>, par exemple « section.hero/h1 ».
"""
import re
from html import escape
from html.parser import HTMLParser

CONTENEURS = {'main', 'section', 'div', 'form', 'aside', 'article', 'header', 'nav', 'ul', 'ol', 'fieldset'}
VIDES = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'}
ALIGNEMENTS = ('gauche', 'centre', 'droite')
COTES = ('gauche', 'droite', 'dessus', 'dessous')
# « dedans » : placé à l'intérieur d'un panneau.
LIENS = COTES + ('dedans',)
TAILLES = ('contenu', 'parent')
# Réglages d'un panneau, la première valeur de chacun étant la valeur par défaut.
BOITE = {'sens': ('rangee', 'colonne'), 'justifier': ('debut', 'centre', 'fin', 'espace'),
         'aligner': ('centre', 'debut', 'fin', 'etirer')}
NOM_BOITE = re.compile(r'boite-\d{1,3}')
PROFONDEUR = 3


def boucle(cle, cibles):
    vues = set()
    while cle in cibles:
        if cle in vues:
            return True
        vues.add(cle)
        cle = cibles[cle]
    return False


class Arbre(HTMLParser):
    def __init__(self, texte):
        super().__init__(convert_charrefs=False)
        self.texte = texte
        self.lignes = [0] + [m.end() for m in re.finditer('\n', texte)]
        self.racine = None
        self.pile = []
        self.feed(texte)
        self.close()

    def position(self):
        ligne, colonne = self.getpos()
        return self.lignes[ligne - 1] + colonne

    def handle_starttag(self, tag, attrs):
        if not self.pile and (tag != 'main' or self.racine):
            return
        debut = self.position()
        brut = self.get_starttag_text()
        noeud = {'tag': tag, 'attrs': dict(attrs), 'debut': debut, 'ouverture': debut + len(brut),
                 'fin': debut + len(brut), 'enfants': []}
        if self.pile:
            self.pile[-1]['enfants'].append(noeud)
        else:
            self.racine = noeud
        if tag not in VIDES and not brut.endswith('/>'):
            self.pile.append(noeud)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        for i in range(len(self.pile) - 1, -1, -1):
            if self.pile[i]['tag'] == tag:
                debut = self.position()
                for ouvert in self.pile[i + 1:]:
                    ouvert['fin'] = debut
                self.pile[i]['fin'] = self.texte.index('>', debut) + 1
                del self.pile[i:]
                return


def cles(noeuds):
    vues, resultat = {}, []
    for noeud in noeuds:
        attrs = noeud['attrs']
        classes = (attrs.get('class') or '').split()
        cle = noeud['tag'] + (f'#{attrs["id"]}' if attrs.get('id') else f'.{classes[0]}' if classes else '')
        vues[cle] = vues.get(cle, 0) + 1
        resultat.append(cle if vues[cle] == 1 else f'{cle}:{vues[cle]}')
    return resultat


def classes_boite(reglages):
    prefixes = {'sens': 'sens', 'justifier': 'j', 'aligner': 'a'}
    return ['boite'] + [f'{prefixes[cle]}-{reglages.get(cle, choix[0])}' for cle, choix in BOITE.items()]


def etiqueter(balise, classes, chemin, ancre=''):
    if classes:
        ajout = ' '.join(classes)
        if re.search(r'\sclass="', balise):
            balise = re.sub(r'(\sclass=")', rf'\g<1>{ajout} ', balise, count=1)
        else:
            balise = re.sub(r'(\s*/?>)$', rf' class="{ajout}"\g<1>', balise)
    if chemin:
        repere = f' data-bloc="{escape(chemin)}"' + (f' data-ancre="{escape(ancre)}"' if ancre else '')
        balise = re.sub(r'(\s*/?>)$', lambda m: f'{repere}{m[1]}', balise)
    return balise


def appliquer(texte, reglages, annoter=False):
    """Retourne la page réorganisée. Les chemins absents de la page sont ignorés.

    Avec annoter (aperçu), chaque élément porte son chemin et les éléments masqués restent visibles, estompés.
    """
    if not annoter and not any(reglages.values()):
        return texte
    racine = Arbre(texte).racine
    if not racine:
        return texte
    ordre = reglages.get('ordre', {})
    alignement = reglages.get('alignement', {})
    masques = set(reglages.get('masques', []))
    ancres = reglages.get('ancres', {})
    tailles = (('larg', reglages.get('largeurs', {})), ('haut', reglages.get('hauteurs', {})))
    boites = {cle: r for cle, r in reglages.get('boites', {}).items() if r is not None}

    def habillage(chemin):
        classes = [f'al-{alignement[chemin]}'] if chemin in alignement else []
        classes += [f'{prefixe}-{valeurs[chemin]}' for prefixe, valeurs in tailles if valeurs.get(chemin)]
        if chemin in masques:
            classes.append('masque-apercu' if annoter else 'masque')
        return classes

    def boite(cle, contenu):
        ouverture = etiqueter('<div>', classes_boite(boites[cle]) + habillage(cle), annoter and cle, ancres.get(cle, ''))
        return f'{ouverture}{contenu}</div>'

    def ancrer(chemin, rendus, suite):
        """Regroupe chaque élément ancré avec sa cible ; les autres gardent l'ordre demandé."""
        prefixe = f'{chemin}/' if chemin else ''
        liens = {}
        for nom in suite:
            cote, _, cible = ancres.get(prefixe + nom, '').partition(':')
            voisin = cible.removeprefix(prefixe)
            permis = cote in COTES or (cote == 'dedans' and prefixe + voisin in boites)
            if permis and cible == prefixe + voisin and voisin != nom and voisin in rendus:
                liens[nom] = (cote, voisin)
        cibles = {nom: voisin for nom, (_cote, voisin) in liens.items()}
        liens = {nom: lien for nom, lien in liens.items() if not boucle(nom, cibles)}

        def groupe(nom):
            cotes = {c: ''.join(groupe(n) for n in suite if liens.get(n) == (c, nom)) for c in LIENS}
            soi = boite(prefixe + nom, cotes['dedans']) if prefixe + nom in boites else rendus[nom]
            if not any(cotes[c] for c in COTES):
                return soi
            return (f'<div class="ancre-pile ancre-bloc">{cotes["dessus"]}<div class="ancre-rang">'
                    f'{cotes["gauche"]}{soi}{cotes["droite"]}</div>{cotes["dessous"]}</div>')

        return [groupe(nom) for nom in suite if nom not in liens]

    def rendre(noeud, chemin, profondeur):
        sortie = etiqueter(texte[noeud['debut']:noeud['ouverture']], habillage(chemin), annoter and chemin,
                           ancres.get(chemin, ''))
        position = noeud['ouverture']
        if noeud['tag'] in CONTENEURS and profondeur < PROFONDEUR:
            noms = cles(noeud['enfants'])
            rendus = {n: rendre(e, f'{chemin}/{n}' if chemin else n, profondeur + 1)
                      for n, e in zip(noms, noeud['enfants'])}
            # Un <div> n'est pas permis directement dans une liste.
            liste = noeud['tag'] in ('ul', 'ol')
            if not liste:
                for cle in boites:
                    parent, _, nom = cle.rpartition('/')
                    if parent == chemin and NOM_BOITE.fullmatch(nom):
                        rendus[nom] = ''
                        noms.append(nom)
            voulus = [n for n in dict.fromkeys(ordre.get(chemin, [])) if n in rendus]
            suite = iter(voulus)
            places = set(voulus)
            finale = [next(suite) if nom in places else nom for nom in noms]
            blocs = [rendus[n] for n in finale] if liste else ancrer(chemin, rendus, finale)
            for i, enfant in enumerate(noeud['enfants']):
                sortie += texte[position:enfant['debut']] + (blocs[i] if i < len(blocs) else '')
                position = enfant['fin']
            sortie += ''.join(blocs[len(noeud['enfants']):])
        return sortie + texte[position:noeud['fin']]

    return texte[:racine['debut']] + rendre(racine, '', 0) + texte[racine['fin']:]


def fusionner(*sources):
    """Les réglages d'une source complètent ou remplacent ceux des précédentes."""
    resultat = {}
    for source in sources:
        for page, reglages in (source or {}).items():
            cible = resultat.setdefault(page, {'ordre': {}, 'alignement': {}, 'masques': [], 'ancres': {},
                                               'largeurs': {}, 'hauteurs': {}, 'boites': {}})
            for cle in ('ancres', 'ordre', 'alignement', 'largeurs', 'hauteurs', 'boites'):
                cible[cle].update(reglages.get(cle, {}))
            if 'masques' in reglages:
                cible['masques'] = reglages['masques']
    return resultat


def valide(mise_en_page):
    """Vérifie la structure d'une mise en page avant de l'appliquer."""
    def chaines(valeur):
        return isinstance(valeur, list) and all(isinstance(x, str) for x in valeur)

    def tailles(valeurs):
        return isinstance(valeurs, dict) and all(x in TAILLES + ('',) for x in valeurs.values())

    def boites(valeurs):
        return isinstance(valeurs, dict) and all(
            NOM_BOITE.fullmatch(cle.rpartition('/')[2]) and (x is None or isinstance(x, dict) and all(
                k in BOITE and v in BOITE[k] for k, v in x.items()))
            for cle, x in valeurs.items())

    return isinstance(mise_en_page, dict) and all(
        re.fullmatch(r'public/[\w-]+\.html', page)
        and isinstance(r, dict)
        and set(r) <= {'ordre', 'alignement', 'masques', 'ancres', 'largeurs', 'hauteurs', 'boites'}
        and tailles(r.get('largeurs', {})) and tailles(r.get('hauteurs', {})) and boites(r.get('boites', {}))
        and isinstance(r.get('ancres', {}), dict) and all(
            isinstance(x, str) and (not x or x.partition(':')[0] in LIENS) for x in r.get('ancres', {}).values())
        and isinstance(r.get('ordre', {}), dict) and all(chaines(x) for x in r.get('ordre', {}).values())
        and isinstance(r.get('alignement', {}), dict) and set(r.get('alignement', {}).values()) <= set(ALIGNEMENTS)
        and chaines(r.get('masques', []))
        for page, r in mise_en_page.items())

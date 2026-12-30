"""Rubrique « Boutique » : pays livrés, modes de livraison, fonctions et e-mails des sites générés."""
import json
import re

# Code → (nom, « en France… » pour les phrases des pages).
PAYS = {
    'FR': ('France métropolitaine', 'en France métropolitaine'), 'BE': ('Belgique', 'en Belgique'),
    'LU': ('Luxembourg', 'au Luxembourg'), 'NL': ('Pays-Bas', 'aux Pays-Bas'), 'ES': ('Espagne', 'en Espagne'),
    'PT': ('Portugal', 'au Portugal'), 'DE': ('Allemagne', 'en Allemagne'), 'IT': ('Italie', 'en Italie'),
    'AT': ('Autriche', 'en Autriche'), 'IE': ('Irlande', 'en Irlande'), 'PL': ('Pologne', 'en Pologne'),
}
PAYS_DEFAUT = ['FR', 'BE', 'LU', 'NL', 'ES', 'PT']
EXCLUSIONS = {'ES': ['Canaries', 'Ceuta', 'Melilla'], 'PT': ['Açores', 'Madère']}
FONCTIONS = {'souhaits': 'Liste de souhaits', 'reclamations': 'Réclamations', 'suggestions': 'Suggestions d’adresses'}
ZONES = {'fr': 'France', 'eu': 'Autres pays', 'all': 'Partout'}
# Tarifs créés par db.js au premier démarrage, proposés comme point de départ.
MODES_DEFAUT = [
    {'nom': 'Mondial Relay', 'description': 'En point relais, 3 à 5 jours ouvrés', 'prix': 450, 'franco': None,
     'relais': True, 'zone': 'fr'},
    {'nom': 'Mondial Relay', 'description': 'En point relais, hors de France', 'prix': 650, 'franco': None,
     'relais': True, 'zone': 'eu'},
    {'nom': 'Colissimo', 'description': 'À domicile, avec suivi', 'prix': 690, 'franco': None, 'relais': False,
     'zone': 'fr'},
    {'nom': 'Delivengo', 'description': 'À domicile, hors de France, avec suivi', 'prix': 990, 'franco': None,
     'relais': False, 'zone': 'eu'},
]

# Masqués dans les pages quand la fonction est retirée.
MASQUES = {
    'souhaits': '#wish, a[href$="#souhaits"], [data-section="souhaits"]',
    'reclamations': 'a[href*="#reclamation"], a[href$="#sav"], [data-section="reclamation"], [data-section="sav"]',
}

# Lignes du noyau remplacées.
REGLAGES_NOYAU = 'const REGLAGES = {};'
TARIFS_NOYAU = 'const TARIFS_DE_DEPART = null;'
COULEUR_NOYAU = "const color = '#4f46e5';"
SIGNATURE_NOYAU = "const signature = '';"


class Invalide(Exception):
    pass


def texte(valeur, champ, maximum, vide=False, lignes=False):
    motif = r'[^\x00-\x09\x0b-\x1f<>]*' if lignes else r'[^\x00-\x1f<>]*'
    if not isinstance(valeur, str):
        raise Invalide(f'{champ} : texte attendu.')
    valeur = valeur.replace('\r\n', '\n').strip()
    if len(valeur) > maximum or (not valeur and not vide) or not re.fullmatch(motif, valeur):
        raise Invalide(f'{champ} : texte vide, trop long (maximum {maximum}) ou avec des caractères refusés.')
    return valeur


def montant(valeur, champ):
    if type(valeur) is not int or not 0 <= valeur <= 1_000_000:
        raise Invalide(f'{champ} : montant invalide.')
    return valeur


def valider(donnees):
    """Réglages vérifiés ; seuls ceux qui diffèrent du noyau sont gardés."""
    if not isinstance(donnees, dict) or set(donnees) - {'pays', 'livraison', 'retirees', 'mail_couleur', 'signature'}:
        raise Invalide('boutique : réglage inconnu.')
    r = {}
    if 'pays' in donnees:
        pays = donnees['pays']
        if not isinstance(pays, list) or set(pays) - set(PAYS):
            raise Invalide('Pays livrés : code inconnu.')
        retenus = [c for c in PAYS if c == 'FR' or c in pays]
        if retenus != PAYS_DEFAUT:
            r['pays'] = retenus
    if 'livraison' in donnees:
        modes = donnees['livraison']
        if not isinstance(modes, list) or not 1 <= len(modes) <= 12:
            raise Invalide('Livraison : de 1 à 12 modes.')
        liste = []
        for m in modes:
            if not isinstance(m, dict) or m.get('zone') not in ZONES:
                raise Invalide('Livraison : mode invalide.')
            franco = m.get('franco')
            liste.append({
                'nom': texte(m.get('nom'), 'Nom du mode de livraison', 60),
                'description': texte(m.get('description', ''), 'Description du mode de livraison', 160, vide=True),
                'prix': montant(m.get('prix'), 'Prix de livraison'),
                'franco': None if franco is None else montant(franco, 'Livraison offerte à partir de'),
                'relais': m.get('relais') is True, 'zone': m['zone']})
        if not any(m['zone'] in ('fr', 'all') for m in liste):
            raise Invalide('Livraison : au moins un mode doit desservir la France.')
        if liste != MODES_DEFAUT:
            r['livraison'] = liste
    if 'retirees' in donnees:
        retirees = donnees['retirees']
        if not isinstance(retirees, list) or set(retirees) - set(FONCTIONS):
            raise Invalide('Fonctions : choix inconnu.')
        if retirees:
            r['retirees'] = [f for f in FONCTIONS if f in retirees]
    couleur = donnees.get('mail_couleur')
    if couleur:
        if not isinstance(couleur, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', couleur):
            raise Invalide('Couleur des e-mails : format #rrggbb attendu.')
        if couleur.lower() != '#4f46e5':
            r['mail_couleur'] = couleur.lower()
    signature = texte(donnees.get('signature', ''), 'Signature des e-mails', 300, vide=True, lignes=True)
    if signature:
        r['signature'] = signature
    return r


def js(valeur):
    return json.dumps(valeur, ensure_ascii=False)


def remplacements(chemin, r):
    """Repères obligatoires du noyau à remplacer dans ce fichier."""
    if chemin == 'src/server.js':
        reglages = {}
        if 'pays' in r:
            reglages['PAYS_LIVRES'] = ','.join(r['pays'])
        if 'retirees' in r:
            reglages['FONCTIONS_RETIREES'] = ','.join(r['retirees'])
        lignes = {}
        if reglages:
            lignes[REGLAGES_NOYAU] = f'const REGLAGES = {js(reglages)};'
        if 'livraison' in r:
            lignes[TARIFS_NOYAU] = f'const TARIFS_DE_DEPART = {js(r["livraison"])};'
        return lignes
    if chemin == 'src/mail.js':
        lignes = {}
        if 'mail_couleur' in r:
            lignes[COULEUR_NOYAU] = f'const color = {js(r["mail_couleur"])};'
        if 'signature' in r:
            lignes[SIGNATURE_NOYAU] = f'const signature = {js(r["signature"])};'
        return lignes
    return {}


def enumerer(elements):
    return ', '.join(elements[:-1]) + f' et {elements[-1]}' if len(elements) > 1 else elements[0]


def phrases_pays(pays):
    """Phrases des pages qui citent les pays livrés : (ancienne → nouvelle) par page."""
    exclus = [x for c in pays for x in EXCLUSIONS.get(c, [])]
    hors = f' (hors {enumerer(exclus)})' if exclus else ''
    noms = enumerer([PAYS[c][0] for c in pays])
    lieux = enumerer([PAYS[c][1] for c in pays])
    return {
        'public/commander.html': (
            'France métropolitaine, Belgique, Luxembourg, Pays-Bas, Espagne et Portugal (hors Canaries, Açores et Madère).',
            f'{noms}{hors}.'),
        'public/cgv.html': (
            'Livraison en France métropolitaine, en Belgique, au Luxembourg, aux Pays-Bas, en Espagne et au Portugal '
            '(hors Canaries, Ceuta, Melilla, Açores et Madère)',
            f'Livraison {lieux}{hors}'),
    }


def appliquer(chemin, contenu, r):
    """Retouches qui ne sont pas des repères : un texte réécrit par l'utilisateur est laissé tel quel."""
    if 'pays' in r:
        ancien, nouveau = phrases_pays(r['pays']).get(chemin, ('', ''))
        if ancien:
            contenu = contenu.replace(ancien, nouveau)
    if chemin == 'public/style.css':
        masques = [MASQUES[f] for f in r.get('retirees', []) if f in MASQUES]
        if masques:
            contenu += f'\n/* Fonctions retirées */\n{", ".join(masques)} {{ display:none !important; }}\n'
    return contenu


def avertissements(r):
    pays = r.get('pays', PAYS_DEFAUT)
    modes = r.get('livraison', MODES_DEFAUT)
    alertes = []
    if len(pays) > 1 and not any(m['zone'] in ('eu', 'all') for m in modes):
        alertes.append('Livraison : aucun mode pour les pays hors de France.')
    if set(pays) - set(PAYS_DEFAUT):
        alertes.append('Pays ajoutés : vérifiez que vos transporteurs les desservent et adaptez les pages légales.')
    return alertes


def schema():
    return {'pays': {k: v[0] for k, v in PAYS.items()}, 'pays_defaut': PAYS_DEFAUT, 'fonctions': FONCTIONS,
            'zones': ZONES, 'modes_defaut': MODES_DEFAUT}

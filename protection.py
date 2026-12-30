"""Protections du service ouvert à tous : quotas par visiteur et taille des demandes."""
import threading
import time

RESERVE = 60          # Demandes possibles d'un coup par visiteur,
RECHARGE = 1.0        # puis par seconde.
SIMULTANEES = 6       # Demandes en cours par visiteur : ce qu'un navigateur ouvre à la fois.
COUTS = {'/api/telecharger': 10, '/api/code': 4, '/api/projet': 3}

TEXTE_MAXI = 20_000
CSS_MAXI = 100_000
TOTAL_MAXI = 600_000  # Caractères d'une demande, images comprises à part.
ELEMENTS_MAXI = 1000  # Entrées d'une liste ou d'un objet.
PROFONDEUR = 12
IMAGES_MAXI = 40
IMAGE_MAXI = 2_800_000


class Refus(Exception):
    def __init__(self, message, code):
        super().__init__(message)
        self.code = code


class Quotas:
    def __init__(self):
        self.verrou = threading.Lock()
        self.visiteurs = {}  # adresse → [réserve, dernier passage, demandes en cours]

    def entrer(self, adresse, chemin):
        cout = COUTS.get(chemin, 1)
        with self.verrou:
            maintenant = time.monotonic()
            if len(self.visiteurs) > 10_000:
                self.visiteurs = {a: v for a, v in self.visiteurs.items()
                                  if v[2] or v[0] + (maintenant - v[1]) * RECHARGE < RESERVE}
            v = self.visiteurs.setdefault(adresse, [RESERVE, maintenant, 0])
            v[0] = min(RESERVE, v[0] + (maintenant - v[1]) * RECHARGE)
            v[1] = maintenant
            if v[0] < cout or v[2] >= SIMULTANEES:
                raise Refus('Trop de demandes : patientez quelques secondes.', 429)
            v[0] -= cout
            v[2] += 1

    def sortir(self, adresse):
        with self.verrou:
            if adresse in self.visiteurs:
                self.visiteurs[adresse][2] -= 1


def borner(demande):
    """Refuse une demande démesurée avant tout travail."""
    if not isinstance(demande, dict):
        raise Refus('Demande invalide.', 400)
    reste = TOTAL_MAXI

    def voir(valeur, cle, niveau):
        nonlocal reste
        if isinstance(valeur, str):
            if len(valeur) > (CSS_MAXI if cle == 'css' else TEXTE_MAXI):
                raise Refus(f'Texte trop long : {cle[:60]}.', 400)
            reste -= len(valeur)
        elif isinstance(valeur, (dict, list)):
            if len(valeur) > ELEMENTS_MAXI or niveau >= PROFONDEUR:
                raise Refus('Projet trop volumineux.', 400)
            for k, x in (valeur.items() if isinstance(valeur, dict) else ((cle, x) for x in valeur)):
                reste -= len(k)
                voir(x, k, niveau + 1)
        reste -= 1
        if reste < 0:
            raise Refus('Projet trop volumineux.', 400)

    for cle, valeur in demande.items():
        if cle == 'images':
            if (not isinstance(valeur, dict) or len(valeur) > IMAGES_MAXI
                    or not all(isinstance(x, str) and len(x) <= IMAGE_MAXI and len(n) <= 60 for n, x in valeur.items())):
                raise Refus(f'Images : {IMAGES_MAXI} au plus, de 2 Mo chacune.', 400)
        else:
            voir(valeur, cle[:60], 1)

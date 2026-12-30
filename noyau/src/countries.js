// Pays livrés : ceux des points relais Mondial Relay retenus (liste à confirmer avec le contrat).
// « postal » valide une adresse ; « search » repère un code postal, même partiel, dans une recherche de relais.
const TOUS = [
  { code: 'FR', name: 'France métropolitaine', postal: '(0[1-9]|[1-8]\\d|9[0-5])\\d{3}', example: '75001',
    city: 'Paris', center: [48.8566, 2.3522] },
  { code: 'BE', name: 'Belgique', postal: '[1-9]\\d{3}', example: '1000', city: 'Bruxelles', center: [50.8466, 4.3528] },
  { code: 'LU', name: 'Luxembourg', postal: '\\d{4}', example: '1111', city: 'Luxembourg', center: [49.6117, 6.1319] },
  { code: 'NL', name: 'Pays-Bas', postal: '[1-9]\\d{3} ?[A-Za-z]{2}', search: '[1-9]\\d{3}( ?[A-Za-z]{2})?',
    example: '1011 AB', city: 'Amsterdam', center: [52.3728, 4.8936] },
  // Hors Canaries, Ceuta et Melilla (douanes et TVA différentes).
  { code: 'ES', name: 'Espagne', postal: '(0[1-9]|[12]\\d|3[0-46-79]|4\\d|50)\\d{3}', example: '28001',
    city: 'Madrid', center: [40.4168, -3.7038] },
  // Hors Açores et Madère.
  { code: 'PT', name: 'Portugal', postal: '[1-8]\\d{3}-\\d{3}', search: '[1-8]\\d{3}(-\\d{3})?', example: '1000-001',
    city: 'Lisbonne', center: [38.7223, -9.1393] },
  { code: 'DE', name: 'Allemagne', postal: '\\d{5}', example: '10115', city: 'Berlin', center: [52.52, 13.405] },
  { code: 'IT', name: 'Italie', postal: '\\d{5}', example: '00184', city: 'Rome', center: [41.9028, 12.4964] },
  { code: 'AT', name: 'Autriche', postal: '[1-9]\\d{3}', example: '1010', city: 'Vienne', center: [48.2082, 16.3738] },
  { code: 'IE', name: 'Irlande', postal: '[A-Za-z]\\d[\\dWw] ?[A-Za-z\\d]{4}', example: 'D02 X285', city: 'Dublin',
    center: [53.3498, -6.2603] },
  { code: 'PL', name: 'Pologne', postal: '\\d{2}-\\d{3}', example: '00-001', city: 'Varsovie', center: [52.2297, 21.0122] },
];

const PAR_DEFAUT = ['FR', 'BE', 'LU', 'NL', 'ES', 'PT'];
export const COUNTRIES = TOUS.filter((c) => PAR_DEFAUT.includes(c.code));

// La France reste toujours livrée.
export function livrerDans(codes) {
  COUNTRIES.splice(0, COUNTRIES.length, ...TOUS.filter((c) => c.code === 'FR' || codes.includes(c.code)));
}

// Les adresses enregistrées avant l'ouverture à l'étranger n'ont pas de pays.
export const countryOf = (code) => COUNTRIES.find((c) => c.code === (code || 'FR'));
export const zoneOf = (code) => ((code || 'FR') === 'FR' ? 'fr' : 'eu');

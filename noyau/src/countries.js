// Pays livrés : ceux des points relais Mondial Relay retenus (liste à confirmer avec le contrat).
// « postal » valide une adresse ; « search » repère un code postal, même partiel, dans une recherche de relais.
export const COUNTRIES = [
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
];

// Les adresses enregistrées avant l'ouverture à l'étranger n'ont pas de pays.
export const countryOf = (code) => COUNTRIES.find((c) => c.code === (code || 'FR'));
export const zoneOf = (code) => ((code || 'FR') === 'FR' ? 'fr' : 'eu');

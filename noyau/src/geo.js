// Suggestions d'adresses : services publics français, et Photon (OpenStreetMap) pour les rues à l'étranger.
// Le navigateur ne les contacte pas : son adresse IP n'est pas transmise, et les requêtes sont en POST
// pour que les adresses saisies restent hors des journaux.
import { cleanString, rateLimit } from './security.js';
import { createMondialRelay } from './mondialrelay.js';
import { countryOf } from './countries.js';

const STREETS_URL = 'https://data.geopf.fr/geocodage/search/';
const COMMUNES_URL = 'https://geo.api.gouv.fr/communes';
const PHOTON_URL = 'https://photon.komoot.io/api/';

// Sans identifiants Mondial Relay : points fictifs, réservés à la démonstration (RELAY_DEMO).
export const relayFinder = (env) => !!createMondialRelay(env) || env.RELAY_DEMO === 'true';
const OFFSETS = [[21, 13], [-32, 41], [48, -37], [-61, -52], [83, 62], [-95, 88]];

function demoRelays({ lat, lon, postalCode, city }) {
  return OFFSETS.map(([north, east], i) => ({
    name: `Point fictif ${i + 1}`, line1: `${i + 1} rue de la Démonstration`, postalCode, city,
    lat: lat + north / 10_000, lon: lon + east / 10_000,
    distance: Math.round(Math.hypot(north * 11.1, east * 11.1 * Math.cos((lat * Math.PI) / 180))),
  })).sort((a, b) => a.distance - b.distance);
}

export function mountGeo(app, { env, requireAuth, fetcher = fetch }) {
  const limit = rateLimit({ windowMs: 15 * 60_000, max: 600 });
  const mondialRelay = createMondialRelay(env, fetcher);

  // Service indisponible : aucune suggestion, la saisie libre reste possible.
  async function get(url, params) {
    try {
      const res = await fetcher(`${url}?${new URLSearchParams(params)}`, {
        redirect: 'error', signal: AbortSignal.timeout(4000), headers: { 'User-Agent': 'maboutique.example' },
      });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  }

  const code = (value) => (/^\d{5}$/.test(value) ? value : '');

  // Rues hors de France. La recherche trouve aussi des commerces ou monuments : seule leur rue est gardée.
  async function foreignStreets(q, postalCode, country) {
    // Numéro saisi (au début ou à la fin), retiré de la recherche qu'il fausse, puis remis sur la rue.
    const typed = (q.match(/^\d{1,4}[a-z]?(?=[\s,])/i) || q.match(/(?<=\s)\d{1,3}[a-z]?$/i))?.[0];
    const name = typed ? q.replace(typed, '').replace(/^[\s,]+|[\s,]+$/g, '') : q;
    const data = await get(PHOTON_URL, [
      ['q', name], ['countrycode', country.code], ['limit', 15], ['layer', 'house'], ['layer', 'street'],
    ]);
    const valid = new RegExp(`^(?:${country.postal})$`);
    const found = new Map();
    for (const { properties: p } of data?.features || []) {
      const street = cleanString(p?.street || (p?.type === 'street' ? p.name : ''), 90);
      const postcode = cleanString(p?.postcode, 8).toUpperCase();
      const city = cleanString(p?.city, 60);
      if (!street || !city || p.countrycode !== country.code || !valid.test(postcode)) continue;
      const line1 = !typed ? street : country.code === 'LU' ? `${typed} ${street}` : `${street} ${typed}`;
      found.set(`${line1}|${postcode}|${city}`, { line1, postalCode: postcode, city });
    }
    const entered = (a) => Number(a.postalCode === postalCode.toUpperCase());
    return [...found.values()].sort((a, b) => entered(b) - entered(a)).slice(0, 8);
  }

  app.post('/api/geo/streets', limit, requireAuth, async (req, res) => {
    const q = cleanString(req.body.q, 100);
    const country = countryOf(cleanString(req.body.country, 2));
    if (!country || q.length < 3 || !/^[\p{L}\p{N}]/u.test(q)) return res.json({ items: [] });
    if (country.code !== 'FR') {
      return res.json({ items: await foreignStreets(q, cleanString(req.body.postalCode, 8), country) });
    }
    const postcode = code(req.body.postalCode);
    const search = async (filter) => {
      const data = await get(STREETS_URL, { q, limit: 8, autocomplete: 1, ...filter });
      return (data?.features || []).map((f) => f.properties)
        .filter((p) => p && ['housenumber', 'street', 'locality'].includes(p.type))
        .map((p) => ({
          line1: cleanString(p.name, 100), postalCode: code(p.postcode), city: cleanString(p.city, 60),
        }))
        .filter((a) => a.line1 && a.postalCode && a.city);
    };
    // Le code postal saisi passe en premier sans exclure le reste : il peut dater d'une autre adresse ou d'un autre pays.
    const [local, all] = await Promise.all([postcode ? search({ postcode }) : [], search()]);
    const found = new Map([...local.slice(0, 4), ...all].map((a) => [JSON.stringify(a), a]));
    res.json({ items: [...found.values()].slice(0, 8) });
  });

  // France : autour de l'adresse géocodée. Ailleurs : d'après le code postal saisi.
  async function locate(q, country) {
    if (country.code === 'FR') {
      const found = (await get(STREETS_URL, { q, limit: 1 }))?.features?.[0];
      const [lon, lat] = found?.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return { country: 'FR', lat, lon, postalCode: code(found.properties?.postcode), city: cleanString(found.properties?.city, 60) };
    }
    const pattern = new RegExp(`(?<![\\dA-Za-z])(?:${country.search || country.postal})(?![\\dA-Za-z])`, 'g');
    const match = [...q.matchAll(pattern)].at(-1);
    if (!match) return null;
    return {
      country: country.code, postalCode: match[0].toUpperCase(),
      city: q.slice(match.index + match[0].length).replace(/^[\s,]+/, '') || country.city,
    };
  }

  // Points relais proches d'une adresse, du plus proche au plus éloigné.
  app.post('/api/relays', limit, requireAuth, async (req, res) => {
    const unavailable = { error: 'Recherche de points relais indisponible.' };
    if (!relayFinder(env)) return res.status(503).json(unavailable);
    const q = cleanString(req.body.q, 150);
    const country = countryOf(cleanString(req.body.country, 2));
    if (!country || q.length < 3 || !/^[\p{L}\p{N}]/u.test(q)) return res.json({ items: [] });
    const place = await locate(q, country);
    if (!place) return res.json({ items: [] });
    if (!mondialRelay) {
      // Sans géocodage à l'étranger, la démonstration place les points autour de la capitale.
      const [lat, lon] = place.lat === undefined ? country.center : [place.lat, place.lon];
      return res.json({ center: { lat, lon }, demo: true, items: demoRelays({ ...place, lat, lon }) });
    }
    if (!place.postalCode) return res.json({ items: [] });
    try {
      const items = await mondialRelay(place);
      const { lat, lon } = place.lat === undefined ? items[0] || {} : place;
      res.json({ center: { lat, lon }, demo: false, items });
    } catch (e) {
      console.error(e.message);
      res.status(502).json(unavailable);
    }
  });

  // Communes d'un code postal, ou codes postaux d'un nom de commune.
  app.post('/api/geo/cities', limit, requireAuth, async (req, res) => {
    const postcode = code(req.body.postalCode);
    const name = cleanString(req.body.city, 60);
    if (!postcode && name.length < 2) return res.json({ items: [] });
    const data = await get(COMMUNES_URL, {
      fields: 'nom,codesPostaux',
      ...(postcode ? { codePostal: postcode } : { nom: name, boost: 'population', limit: 10 }),
    });
    const items = (Array.isArray(data) ? data : [])
      .map((c) => ({
        city: cleanString(c?.nom, 60),
        postalCodes: (Array.isArray(c?.codesPostaux) ? c.codesPostaux : []).filter(code),
      }))
      .filter((c) => c.city);
    res.json({ items });
  });
}

// Recherche de points relais Mondial Relay (API SOAP, WSI4_PointRelais_Recherche).
import { createHash } from 'node:crypto';
import { cleanString } from './security.js';

const URL_MR = 'https://api.mondialrelay.com/Web_Services.asmx';
const NS = 'http://www.mondialrelay.fr/webservice/';
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decode = (text) => text.replace(/&(#\d+|amp|lt|gt|quot|apos);/g,
  (_, e) => (e[0] === '#' ? String.fromCodePoint(Number(e.slice(1))) : ENTITIES[e]));
const tag = (xml, name) => decode(xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] || '');
const number = (text) => Number.parseFloat(text.replace(',', '.'));
const metres = (a, b) => Math.round(111_195 * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)));

// Sans enseigne ni clé privée : null. La clé ne sert qu'à signer, elle n'est jamais transmise.
export function createMondialRelay(env, fetcher = fetch) {
  const enseigne = env.MR_ENSEIGNE;
  const key = env.MR_PRIVATE_KEY;
  if (!enseigne || !key) return null;

  return async function search(place) {
    const located = place.lat !== undefined;
    // L'ordre des champs fait partie de la signature.
    const fields = {
      Enseigne: enseigne, Pays: place.country || 'FR', NumPointRelais: '', Ville: '',
      CP: place.postalCode.match(/^\d+/)?.[0] || '', Latitude: '', Longitude: '',
      Taille: '', Poids: '', Action: '24R', DelaiEnvoi: '0', RayonRecherche: '', TypeActivite: '', NACE: '',
      NombreResultats: '10',
    };
    fields.Security = createHash('md5').update(Object.values(fields).join('') + key).digest('hex').toUpperCase();
    const xml = Object.entries(fields)
      .map(([k, v]) => `<${k}>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${k}>`).join('');
    const res = await fetcher(URL_MR, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}WSI4_PointRelais_Recherche"` },
      body: '<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">'
        + `<soap:Body><WSI4_PointRelais_Recherche xmlns="${NS}">${xml}</WSI4_PointRelais_Recherche></soap:Body></soap:Envelope>`,
    });
    const body = await res.text();
    const stat = tag(body, 'STAT');
    if (!res.ok || stat !== '0') throw new Error(`Mondial Relay : STAT ${stat || res.status}`);
    const points = [...body.matchAll(/<PointRelais_Details>([\s\S]*?)<\/PointRelais_Details>/g)]
      .map(([, p]) => {
        const point = { lat: number(tag(p, 'Latitude')), lon: number(tag(p, 'Longitude')) };
        return {
          ...point,
          name: cleanString(tag(p, 'LgAdr1'), 60), line1: cleanString(tag(p, 'LgAdr3'), 60),
          postalCode: cleanString(tag(p, 'CP'), 8), city: cleanString(tag(p, 'Ville'), 60),
          id: cleanString(tag(p, 'Num'), 10),
          distance: located ? metres(place, point) : Number.parseInt(tag(p, 'Distance'), 10) || 0,
        };
      })
      .filter((p) => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lon));
    return points.sort((a, b) => a.distance - b.distance);
  };
}

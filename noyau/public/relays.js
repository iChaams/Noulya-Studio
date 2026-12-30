// Choix d'un point relais : recherche autour d'une adresse, liste déroulante et carte.
import { el, api } from './layout.js';

const $ = (id) => document.getElementById(id);
// Fond de carte public de l'IGN, sans clé.
const TILES = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2'
  + '&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
// L'IGN ne couvre que la France : ailleurs, OpenStreetMap (qui exige de connaître le site appelant).
const BASEMAPS = {
  ign: [TILES, { maxZoom: 19, attribution: '© IGN – Plan IGN' }],
  osm: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    { maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }],
};
const labelOf = (p) => `${p.name}, ${p.line1}, ${p.postalCode} ${p.city}`;
// Le numéro du point (Mondial Relay) ou la mention FICTIF suit la commande.
const valueOf = (p) => `${p.id ? `n° ${p.id}` : 'FICTIF'} – ${labelOf(p)}`.slice(0, 200);

let library;
function leaflet() {
  library ||= new Promise((resolve, reject) => {
    document.head.append(
      el('link', { rel: 'stylesheet', href: '/vendor/leaflet.css' }),
      el('script', { src: '/vendor/leaflet.js', onload: () => resolve(window.L), onerror: reject }));
  });
  return library;
}

// address() : adresse et pays de livraison, proposés tant que le client ne cherche pas ailleurs.
export function relayPicker(address) {
  const query = $('relayQuery');
  const select = $('relaySelect');
  const chosen = $('relay');
  let proposed = address();
  let method;
  let searched = '';
  let request = 0;
  let map;
  let layer;
  let tiles;
  let markers = [];
  $('relayFinder').hidden = false;
  $('relayManual').hidden = true;

  const highlight = () => markers.forEach(({ marker, value }) => {
    marker.setStyle({ color: value === chosen.value ? '#b3261e' : '#2f5d8a', fillOpacity: value === chosen.value ? 0.9 : 0.5 });
    if (value === chosen.value) marker.openPopup();
  });
  const pick = (value) => {
    chosen.value = value;
    select.value = value;
    highlight();
  };
  select.addEventListener('change', () => pick(select.value));

  async function draw(center, points, country) {
    const L = await leaflet();
    $('relayMap').hidden = !points.length;
    if (!points.length) return;
    if (!map) {
      map = L.map('relayMap', { scrollWheelZoom: false });
      map.attributionControl.setPrefix(false);
      layer = L.layerGroup().addTo(map);
    }
    const basemap = country === 'FR' ? 'ign' : 'osm';
    if (tiles?.basemap !== basemap) {
      tiles?.remove();
      tiles = Object.assign(L.tileLayer(...BASEMAPS[basemap]), { basemap }).addTo(map);
    }
    map.invalidateSize();
    layer.clearLayers();
    L.circleMarker([center.lat, center.lon], { radius: 5, color: '#222', fillOpacity: 1 }).addTo(layer);
    markers = points.map((p) => {
      const marker = L.circleMarker([p.lat, p.lon], { radius: 10 })
        .bindPopup(el('span', { textContent: labelOf(p) }))
        .on('click', () => pick(valueOf(p)))
        .addTo(layer);
      return { marker, value: valueOf(p) };
    });
    map.fitBounds([[center.lat, center.lon], ...points.map((p) => [p.lat, p.lon])], { padding: [30, 30] });
    highlight();
  }

  async function search() {
    const q = query.value.trim();
    const { country } = address();
    const key = `${method.id}|${country}|${q}`;
    if (q.length < 3 || key === searched) return;
    searched = key;
    request += 1;
    const current = request;
    try {
      const { center, items, demo } = await api('/api/relays', 'POST', { q, country });
      if (current !== request) return;
      $('relayManual').hidden = true;
      select.replaceChildren(
        el('option', { value: '', textContent: items.length ? 'Choisissez un point relais' : 'Aucun point relais : précisez le code postal' }),
        ...items.map((p) => el('option', {
          value: valueOf(p), textContent: p.distance ? `${labelOf(p)} (${p.distance} m)` : labelOf(p),
        })));
      pick(items.some((p) => valueOf(p) === chosen.value) ? chosen.value : '');
      $('relayNotice').textContent = demo ? `${method.name} : points fictifs de démonstration.` : '';
      await draw(center, items, country);
    } catch (e) {
      searched = '';
      $('relayManual').hidden = false;
      $('relayNotice').textContent = e.message;
    }
  }

  // Reprend l'adresse de livraison si le client n'a pas saisi une autre recherche ou changé de pays.
  const refresh = () => {
    const current = address();
    if (current.country !== proposed.country) {
      query.value = '';
      chosen.value = '';
      select.replaceChildren();
      $('relayMap').hidden = true;
    }
    // Carte masquée : sa taille serait nulle, la recherche attend qu'elle s'affiche.
    const visible = method?.relay && $('relayFinder').offsetParent;
    if (visible && (!query.value || query.value === proposed.q)) query.value = current.q;
    proposed = current;
    if (visible) search();
  };

  $('relaySearch').addEventListener('click', search);
  query.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    search();
  });

  return {
    refresh,
    select(next) {
      method = next;
      refresh();
    },
  };
}

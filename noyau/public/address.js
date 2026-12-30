// Aide à la saisie des adresses : noms de rues, et ville et code postal remplis l'un par l'autre.
import { el, api } from './layout.js';

let lists = 0;

// Comparaison de noms de communes : accents, tirets et « St » ignorés.
const plain = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\bste?\b/g, (s) => (s === 'st' ? 'saint' : 'sainte'));

function suggestions(input, search) {
  const list = el('ul', { id: `suggestions${lists += 1}`, className: 'suggestions', hidden: true });
  list.setAttribute('role', 'listbox');
  const box = el('div', { className: 'combo' });
  input.before(box);
  box.append(input, list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  let items = [];
  let active = -1;
  let timer;
  let request = 0;
  const close = () => {
    clearTimeout(timer);
    request += 1;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const choose = (i) => {
    close();
    items[i].pick();
  };
  const highlight = (i) => {
    active = (i + items.length) % items.length;
    [...list.children].forEach((li, n) => li.setAttribute('aria-selected', String(n === active)));
    input.setAttribute('aria-activedescendant', list.children[active].id);
    list.children[active].scrollIntoView({ block: 'nearest' });
  };
  const render = (found) => {
    items = found;
    active = -1;
    list.replaceChildren(...items.map((item, i) => {
      const li = el('li', { id: `${list.id}-${i}`, textContent: item.label, onclick: () => choose(i) });
      li.setAttribute('role', 'option');
      return li;
    }));
    list.hidden = !items.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
  };

  input.addEventListener('input', () => {
    close();
    const current = request;
    timer = setTimeout(async () => {
      const found = await search(input.value.trim()).catch(() => []);
      // Réponse dépassée, ou champ quitté entre-temps.
      if (current === request && document.activeElement === input) render(found);
    }, 250);
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      highlight(e.key === 'ArrowDown' ? active + 1 : (active < 0 ? items.length : active) - 1);
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      close();
    }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());
  input.addEventListener('blur', close);
}

// Hors de France, seules les rues sont suggérées : leur choix remplit le code postal et la ville.
export function addressAssist({ line1, postalCode, city, countryCode }) {
  const french = () => !countryCode || countryCode.value === 'FR';
  // Sinon le navigateur superpose sa propre liste à la nôtre.
  line1.autocomplete = 'off';
  // Ville ou code rempli par nous : peut être remplacé, contrairement à une saisie du client.
  const filled = new Map();
  const set = (input, value) => {
    input.value = value;
    filled.set(input, value);
  };
  const replaceable = (input) => !input.value || input.value === filled.get(input);
  const cities = async (body) => (await api('/api/geo/cities', 'POST', body)).items;
  const pair = (postal, name) => ({
    label: `${postal} ${name}`,
    pick: () => {
      set(postalCode, postal);
      set(city, name);
    },
  });

  suggestions(line1, async (q) => {
    if (q.length < 3) return [];
    const country = countryCode?.value || 'FR';
    const { items } = await api('/api/geo/streets', 'POST', { q, country, postalCode: postalCode.value });
    // Numéro inconnu de la base : on garde celui qui a été saisi (à l'étranger, le serveur s'en charge).
    const number = country === 'FR' && q.match(/^\d+(\s?(bis|ter|quater))?\b/i)?.[0];
    return items.map((a) => {
      const street = number && !/^\d/.test(a.line1) ? `${number} ${a.line1}` : a.line1;
      return {
        label: `${street}, ${a.postalCode} ${a.city}`,
        pick: () => {
          line1.value = street.slice(0, 100);
          set(postalCode, a.postalCode);
          set(city, a.city);
        },
      };
    });
  });

  suggestions(postalCode, async (value) => {
    if (!/^\d{5}$/.test(value) || !french()) return [];
    const found = await cities({ postalCode: value });
    if (postalCode.value !== value) return [];
    if (found.length === 1) {
      set(city, found[0].city);
      return [];
    }
    if (found.some((c) => plain(c.city) === plain(city.value))) return [];
    if (found.length && city.value && replaceable(city)) set(city, '');
    return found.map((c) => pair(value, c.city));
  });

  suggestions(city, async (value) => {
    if (value.length < 2 || !french()) return [];
    const found = await cities({ city: value });
    return found.flatMap((c) => c.postalCodes.map((postal) => pair(postal, c.city))).slice(0, 30);
  });

  // Ville tapée en entier sans choisir de suggestion : son code, s'il n'y en a qu'un.
  city.addEventListener('change', async () => {
    const value = city.value;
    if (value.length < 2 || !french() || !replaceable(postalCode)) return;
    const found = await cities({ city: value }).catch(() => []);
    const codes = new Set(found.filter((c) => plain(c.city) === plain(value)).flatMap((c) => c.postalCodes));
    if (codes.size === 1 && city.value === value && replaceable(postalCode)) set(postalCode, [...codes][0]);
  });
}

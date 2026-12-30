// Listes de pays des formulaires d'adresse ; le format du code postal suit le pays choisi.
import { el } from './layout.js';

export function bindCountry(select, postal, countries) {
  select.replaceChildren(...countries.map((c) => el('option', { value: c.code, textContent: c.name })));
  select.value = 'FR';
  const apply = () => {
    const country = countries.find((c) => c.code === select.value);
    postal.pattern = country.postal;
    postal.title = `Exemple : ${country.example}`;
    postal.inputMode = ['NL', 'PT'].includes(country.code) ? 'text' : 'numeric';
  };
  select.addEventListener('change', apply);
  apply();
  return apply;
}

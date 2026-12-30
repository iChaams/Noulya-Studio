import { el, api, config, price, cart, saveCart, holdOrder, forgetOrder, releaseOrder } from './layout.js';
import { day, statusOf, orderActions } from './order-actions.js';
import { addressAssist } from './address.js';
import { bindCountry } from './countries.js';
import { relayPicker } from './relays.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// Saisie de la commande, gardée dans l'onglet pour la retrouver en revenant en arrière.
const DRAFT = 'maboutique-checkout';
const ADDRESS = ['countryCode', 'firstName', 'lastName', 'line1', 'line2', 'postalCode', 'city', 'phone'];

function readDraft(owner) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT));
    return draft?.owner === owner ? draft : null;
  } catch {
    return null;
  }
}

function show(text, type = 'error') {
  $('msg').textContent = text;
  $('msg').className = text ? `msg ${type}` : 'msg';
}

const totals = (subtotal, shipping, total) => [
  ['Articles', price(subtotal)], ['Livraison', shipping === 0 ? 'offerte' : price(shipping)], ['Total à payer', price(total)],
].flatMap(([term, value]) => [el('dt', { textContent: term }), el('dd', { textContent: value })]);

const itemRow = (name, size, qty, unit) => el('li', {},
  el('span', { textContent: `${qty} × ${name}${size ? ` – taille ${size}` : ''}` }),
  el('strong', { textContent: price(unit * qty) }));

async function signedIn() {
  try {
    return await api('/api/me');
  } catch {
    location.href = '/login.html';
    return new Promise(() => {});
  }
}

const pages = {
  async checkout() {
    const me = await signedIn();
    if (me.needsCompletion) { location.href = '/profile.html'; return; }
    // Retour depuis la page de paiement : la réservation du stock est levée.
    if (await releaseOrder(params.get('cancel') || undefined)) {
      history.replaceState(null, '', location.pathname);
      show('Paiement interrompu. Modifiez votre commande si besoin, puis payez à nouveau.', 'ok');
    }
    // Le bouton « Précédent » peut réafficher la page figée : on la recharge.
    addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

    const lines = cart();
    if (!lines.length) { location.href = '/panier.html'; return; }
    const [{ items: products }, { enabled, relayFinder, methods, countries, country }] = await Promise.all([
      api(`/api/products?ids=${[...new Set(lines.map((l) => l.id))].join(',')}`), api('/api/shipping'),
    ]);
    const kept = lines.flatMap((l) => {
      const product = products.find((p) => p.id === l.id);
      return product ? [{ ...l, product }] : [];
    });
    if (kept.length !== lines.length) { location.href = '/panier.html'; return; }

    const subtotal = kept.reduce((sum, l) => sum + l.product.price * l.qty, 0);
    const cost = (m) => (m.freeFrom !== null && subtotal >= m.freeFrom ? 0 : m.price);
    let chosen;
    let picker;
    const update = () => {
      $('totals').replaceChildren(...totals(subtotal, chosen ? cost(chosen) : 0, subtotal + (chosen ? cost(chosen) : 0)));
      $('relayBox').hidden = !chosen?.relay;
      picker?.select(chosen);
    };

    $('items').replaceChildren(...kept.map((l) => itemRow(l.product.name, l.size, l.qty, l.product.price)));
    const rows = methods.map((m) => el('label', { className: 'choice' },
      el('input', { type: 'radio', name: 'shippingId', value: m.id, onchange: () => { chosen = m; update(); } }),
      el('span', {}, el('strong', { textContent: m.name }), el('br'),
        `${m.description}${m.freeFrom !== null ? ` · offerte dès ${price(m.freeFrom)}` : ''}`),
      el('strong', { textContent: cost(m) ? price(cost(m)) : 'Offerte' })));
    $('carriers').append(...rows);

    const form = $('checkout');
    const applyCountry = bindCountry(form.countryCode, form.postalCode, countries);
    const applyBillCountry = bindCountry($('billCountryCode'), $('billPostalCode'), countries);
    // Seuls les modes de livraison du pays choisi sont proposés.
    const filterMethods = () => {
      const zone = form.countryCode.value === 'FR' ? 'fr' : 'eu';
      const offered = methods.filter((m) => m.zone === 'all' || m.zone === zone);
      rows.forEach((row, i) => { row.hidden = !offered.includes(methods[i]); });
      // Au changement de pays, on garde le même type de livraison (relais ou domicile).
      if (!offered.includes(chosen)) chosen = offered.find((m) => m.relay === chosen?.relay) || offered[0];
      if (chosen) rows[methods.indexOf(chosen)].querySelector('input').checked = true;
      update();
    };
    form.countryCode.addEventListener('change', filterMethods);
    form.countryCode.value = country;
    applyCountry();
    filterMethods();

    form.firstName.value = me.firstName;
    form.lastName.value = me.lastName;
    addressAssist(form);
    addressAssist({
      line1: $('billLine1'), postalCode: $('billPostalCode'), city: $('billCity'), countryCode: $('billCountryCode'),
    });

    const saved = await api('/api/addresses').catch(() => []);
    const label = (a) => `${a.line1}, ${a.postalCode} ${a.city}${a.countryCode && a.countryCode !== 'FR' ? ` (${a.country})` : ''}`;
    const fill = (a) => {
      for (const name of ['firstName', 'lastName', 'line1', 'line2', 'postalCode', 'city', 'phone']) {
        form[name].value = a?.[name] || (name === 'firstName' || name === 'lastName' ? me[name] : '');
      }
      // Une adresse enregistrée sans pays date de la livraison en France seule.
      form.countryCode.value = a ? a.countryCode || 'FR' : country;
      applyCountry();
      filterMethods();
      $('saveBox').hidden = !!a || saved.length >= 5;
    };
    if (saved.length) {
      $('savedBox').hidden = false;
      $('saved').append(
        ...saved.map((a) => el('option', { value: a.id, textContent: label(a) })),
        el('option', { value: '', textContent: 'Nouvelle adresse' }));
      $('saved').addEventListener('change', (e) => fill(saved.find((a) => String(a.id) === e.target.value)));
      fill(saved[0]);
    }

    const billFields = [...$('billing').querySelectorAll('[data-bill]')];
    const fillBilling = (a) => {
      for (const input of billFields) {
        const name = input.dataset.bill;
        input.value = a?.[name] || (name === 'firstName' || name === 'lastName' ? me[name] : '');
        if (name === 'countryCode') input.value ||= a ? 'FR' : country;
      }
      applyBillCountry();
    };
    const toggleBilling = () => {
      $('billing').disabled = $('billing').hidden = $('sameBilling').checked;
    };
    const preferred = saved.find((a) => a.isBilling);
    fillBilling(preferred);
    if (saved.length) {
      $('billSavedBox').hidden = false;
      $('billSaved').append(
        ...saved.map((a) => el('option', { value: a.id, textContent: label(a) })),
        el('option', { value: '', textContent: 'Nouvelle adresse' }));
      $('billSaved').value = preferred?.id || '';
      $('billSaved').addEventListener('change', (e) => fillBilling(saved.find((a) => String(a.id) === e.target.value)));
    }
    $('sameBilling').checked = !preferred || preferred.id === saved[0].id;
    $('sameBilling').addEventListener('change', toggleBilling);

    const fields = [...form.querySelectorAll('input[id]:not([type=checkbox]), #countryCode, #billCountryCode')];
    const draft = readDraft(me.username);
    if (draft) {
      for (const input of fields) input.value = draft.fields[input.id] ?? input.value;
      applyCountry();
      applyBillCountry();
      const match = (inputId) => saved.find((a) => ADDRESS.every((name) => !$(inputId(name))
        || $(inputId(name)).value === (a[name] || (name === 'countryCode' ? 'FR' : ''))));
      if (saved.length) {
        const shipped = match((name) => name);
        $('saved').value = shipped?.id || '';
        $('saveBox').hidden = !!shipped || saved.length >= 5;
        $('billSaved').value = match((name) => `bill${name[0].toUpperCase()}${name.slice(1)}`)?.id || '';
      }
      $('sameBilling').checked = draft.sameBilling;
      chosen = methods.find((m) => m.id === draft.shippingId) || chosen;
      filterMethods();
    }
    let step = 0;
    addEventListener('pagehide', () => sessionStorage.setItem(DRAFT, JSON.stringify({
      owner: me.username,
      fields: Object.fromEntries(fields.map((input) => [input.id, input.value])),
      sameBilling: $('sameBilling').checked,
      shippingId: chosen?.id,
      step,
    })));

    toggleBilling();

    const sections = [...form.querySelectorAll('[data-step]')];
    const invalidField = (index) => [...sections[index].querySelectorAll('input, select')].find((i) => !i.checkValidity());
    const relayMissing = () => chosen?.relay && !$('relay').value.trim();
    const complete = (index) => !invalidField(index) && (index !== 1 || (!!chosen && !relayMissing()));
    const countryName = (code) => (code === 'FR' ? '' : `\n${countries.find((c) => c.code === code).name}`);
    const addressText = (value) => `${value('firstName')} ${value('lastName')}\n${value('line1')}\n${
      value('line2') ? `${value('line2')}\n` : ''}${value('postalCode')} ${value('city')}${countryName(value('countryCode'))}`;
    const review = () => {
      $('reviewAddress').textContent = `${addressText((name) => form[name].value)}\n${form.phone.value}`;
      $('reviewBilling').textContent = $('sameBilling').checked ? 'Identique à l’adresse de livraison'
        : addressText((name) => form.querySelector(`[data-bill="${name}"]`).value);
      $('reviewShipping').textContent = [chosen.name, chosen.relay && $('relay').value].filter(Boolean).join('\n');
    };
    // Étape demandée, ou la première encore incomplète avant elle.
    const showStep = (target) => {
      const blocked = sections.findIndex((_, i) => i < target && !complete(i));
      step = blocked < 0 ? target : blocked;
      sections.forEach((section, i) => { section.hidden = i !== step; });
      form.querySelectorAll('.steps button').forEach((button, i) => {
        button.classList.toggle('done', i < step);
        if (i === step) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
      });
      if (step === 2) review();
      if (step === 1) picker?.refresh();
      return blocked < 0;
    };
    const goTo = (target) => {
      show('');
      const reached = showStep(target);
      history.pushState({ step }, '');
      form.scrollIntoView({ block: 'start' });
      sections[step].querySelector('h2').focus({ preventScroll: true });
      if (reached) return;
      const field = invalidField(step);
      if (field) field.reportValidity();
      else show(relayMissing() ? 'Choisissez un point relais.' : 'Choisissez un mode de livraison.');
    };
    form.addEventListener('click', (e) => {
      const button = e.target.closest('[data-goto]');
      if (button) goTo(Number(button.dataset.goto));
    });
    // Entrée passe à l'étape suivante au lieu d'envoyer la commande.
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.defaultPrevented || step === 2 || !e.target.matches('input, select')) return;
      e.preventDefault();
      goTo(step + 1);
    });
    // Le bouton « Précédent » du navigateur revient à l'étape précédente.
    addEventListener('popstate', (e) => showStep(e.state?.step || 0));

    form.hidden = false;
    if (relayFinder) {
      picker = relayPicker(() => ({
        q: [form.line1.value, form.postalCode.value, form.city.value].filter(Boolean).join(' '),
        country: form.countryCode.value,
      }));
      picker.select(chosen);
      // Adresse modifiée ou autre adresse enregistrée : la liste des relais suit.
      form.addEventListener('focusout', picker.refresh);
      $('saved').addEventListener('change', picker.refresh);
    }
    showStep(draft?.step || 0);
    history.replaceState({ step }, '');
    if (!enabled) {
      $('pay').disabled = true;
      show('Le paiement en ligne n’est pas encore activé.');
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!complete(0) || !complete(1)) { goTo(2); return; }
      $('pay').disabled = true;
      try {
        if (!chosen) throw new Error('Choisissez un mode de livraison.');
        const data = Object.fromEntries(new FormData(form));
        const { id, url } = await api('/api/orders', 'POST', {
          items: kept.map(({ id, size, qty }) => ({ id, size, qty })),
          shippingId: chosen.id,
          relay: data.relay,
          address: data,
          billing: $('sameBilling').checked
            ? undefined : Object.fromEntries(billFields.map((input) => [input.dataset.bill, input.value])),
          expectedTotal: subtotal + cost(chosen),
          acceptTerms: form.acceptTerms.checked,
        });
        // Un échec d'enregistrement de l'adresse ne doit pas empêcher de payer.
        if (form.saveAddress.checked && !$('saveBox').hidden) await api('/api/addresses', 'POST', data).catch(() => {});
        holdOrder(id);
        location.href = url;
      } catch (err) {
        show(err.message);
        $('pay').disabled = false;
      }
    });
  },

  async order() {
    const me = await signedIn();
    await config;
    const o = await api(`/api/orders/${encodeURIComponent(params.get('id'))}`);
    $('title').textContent = `Commande ${o.reference} du ${day(o.createdAt)}`;
    const render = (order) => {
      $('status').textContent = statusOf(order);
      $('actions').replaceChildren(orderActions(order, {
        onError: (err) => show(err.message),
        onChange: (updated) => { render(updated); show('Commande annulée.', 'ok'); },
      }));
    };
    render(o);
    $('print').addEventListener('click', () => print());
    $('items').replaceChildren(...o.items.map((i) => itemRow(i.name, i.size, i.qty, i.price)));
    $('totals').replaceChildren(...totals(o.subtotal, o.shipping.price, o.total));
    const a = o.address;
    $('address').textContent = [`${a.firstName} ${a.lastName}`, a.line1, a.line2, `${a.postalCode} ${a.city}`, a.country,
      a.relay && `Point relais : ${a.relay}`].filter(Boolean).join('\n');
    const b = o.billing;
    $('billingAddress').textContent = [`${b.firstName} ${b.lastName}`, b.line1, b.line2, `${b.postalCode} ${b.city}`, b.country]
      .filter(Boolean).join('\n');
    $('carrier').textContent = o.tracking ? `${o.shipping.name} · suivi ${o.tracking}` : o.shipping.name;
    $('order').hidden = false;
    if (params.has('success')) {
      forgetOrder();
      if (o.status === 'pending') show('Paiement en cours de confirmation, actualisez la page dans un instant.', 'ok');
      else if (o.status === 'paid' || o.status === 'shipped') {
        saveCart([]);
        sessionStorage.removeItem(DRAFT);
        show('Merci ! Votre paiement est confirmé.', 'ok');
      }
    }
  },
};

pages[document.body.dataset.page]().catch((err) => show(err.message));

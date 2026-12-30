// Commandes côté client : libellés et actions partagés entre l'espace client et le détail.
import { el, api, price, cart, saveCart } from './layout.js';

export const day = (date) => date.slice(0, 10).split('-').reverse().join('/');

export const statusOf = (o) => ({
  pending: 'En attente de paiement',
  paid: 'Payée, en préparation',
  shipped: 'Expédiée',
  cancelling: 'Annulation en cours',
  cancelled: o.refunded ? 'Annulée et remboursée' : 'Annulée',
}[o.status]);

// Le panier vérifie ensuite le stock et les prix du jour.
function reorder(o) {
  const lines = cart();
  for (const i of o.items) {
    const line = lines.find((l) => l.id === i.id && l.size === i.size);
    if (line) line.qty = Math.max(line.qty, i.qty);
    else lines.push({ id: i.id, size: i.size, qty: i.qty });
  }
  saveCart(lines);
  location.href = '/panier.html';
}

export function orderActions(o, { onChange, onError }) {
  const button = (textContent, onclick, className = 'secondary') =>
    el('button', { type: 'button', className, textContent, onclick });
  const cancel = (refund) => async (event) => {
    const question = refund
      ? `Annuler la commande ${o.reference} ? ${price(o.total)} seront remboursés sur votre carte.`
      : `Annuler la commande ${o.reference} ?`;
    if (!confirm(question)) return;
    const clicked = event.currentTarget;
    clicked.disabled = true;
    try {
      const updated = await api(`/api/orders/${o.id}/cancel`, 'POST', { refund });
      onChange(updated);
    } catch (err) {
      clicked.disabled = false;
      onError(err);
    }
  };
  return el('div', { className: 'actions' },
    o.status === 'paid' ? button('Annuler', cancel(true)) : null,
    o.status === 'pending' ? button('Annuler', cancel(false)) : null,
    button('Commander à nouveau', () => reorder(o)),
    ...o.invoices.map((i) => el('a', {
      className: 'btn secondary', href: `/api/orders/${o.id}/invoices/${i.kind}`,
      textContent: i.kind === 'credit' ? 'Avoir (PDF)' : 'Facture (PDF)',
    })),
    o.status === 'shipped'
      ? el('a', { className: 'btn secondary', href: `/profile.html#reclamation-${o.id}`, textContent: 'Retour ou problème' })
      : null);
}

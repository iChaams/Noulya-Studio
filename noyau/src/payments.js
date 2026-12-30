// Paiement par Stripe Checkout : la carte est saisie chez Stripe, jamais sur ce site.
import Stripe from 'stripe';

export function createPayments(env) {
  if (!env.STRIPE_SECRET_KEY) return null;
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { timeout: 10_000, maxNetworkRetries: 1 });

  return {
    async createSession({ orderId, reference, email, items, shipping, expiresAt, successUrl, cancelUrl }) {
      const amount = (unit_amount) => ({ currency: 'eur', unit_amount });
      return stripe.checkout.sessions.create({
        mode: 'payment',
        allowed_payment_method_types: ['card'],
        locale: 'fr',
        customer_email: email,
        client_reference_id: String(orderId),
        payment_intent_data: { description: `Commande ${reference}` },
        line_items: items.map((i) => ({
          quantity: i.qty,
          price_data: { ...amount(i.price), product_data: { name: i.size ? `${i.name} – taille ${i.size}` : i.name } },
        })),
        shipping_options: [{
          shipping_rate_data: {
            type: 'fixed_amount', display_name: shipping.name,
            fixed_amount: { amount: shipping.price, currency: 'eur' },
          },
        }],
        expires_at: Math.floor(expiresAt / 1000),
        success_url: successUrl,
        cancel_url: cancelUrl,
      });
    },
    retrieve: (id) => stripe.checkout.sessions.retrieve(id),
    // Remboursement intégral sur la carte d'origine ; la clé d'idempotence empêche un double remboursement.
    async refund(sessionId, orderId) {
      const { payment_intent: intent } = await stripe.checkout.sessions.retrieve(sessionId);
      await stripe.refunds.create({ payment_intent: intent }, { idempotencyKey: `refund-order-${orderId}` });
    },
    expire: (id) => stripe.checkout.sessions.expire(id),
    // Lève une erreur si la signature ne correspond pas.
    parseEvent(raw, signature) {
      if (!env.STRIPE_WEBHOOK_SECRET) throw new Error('STRIPE_WEBHOOK_SECRET absent');
      return stripe.webhooks.constructEvent(raw, signature, env.STRIPE_WEBHOOK_SECRET);
    },
  };
}

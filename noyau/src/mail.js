import nodemailer from 'nodemailer';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createMailer(env) {
  const port = Number(env.SMTP_PORT || 587);
  const transport = env.SMTP_HOST
    ? nodemailer.createTransport({
        host: env.SMTP_HOST,
        port,
        secure: port === 465,
        requireTLS: true,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      })
    : null;
  const from = env.MAIL_FROM || 'Maboutique <no-reply@maboutique.example>';
  const color = '#4f46e5';
  const signature = '';

  async function send(to, subject, intro, url, label, replyTo, attachment) {
    const body = url ? `${intro}\n${url}` : intro;
    const text = signature ? `${body}\n\n${signature}` : body;
    if (!transport) {
      // Les liens contiennent des secrets : jamais dans les logs de production.
      if (env.NODE_ENV === 'production') throw new Error('SMTP non configuré');
      console.log(`[mail non envoyé - SMTP non configuré]\nÀ: ${to}\nSujet: ${subject}\n${text}\n`);
      return;
    }
    const button = url
      ? `<p><a href="${esc(url)}" style="background:${color};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${esc(label)}</a></p>` +
        `<p style="color:#666;font-size:13px">Ou copiez ce lien : ${esc(url)}</p>`
      : '';
    const foot = signature ? `<p style="white-space:pre-wrap;color:#666;font-size:13px">${esc(signature)}</p>` : '';
    const html = `<div style="font-family:sans-serif;max-width:480px;margin:auto">    <h2>${esc(subject)}</h2><p style="white-space:pre-wrap">${esc(intro)}</p>${button}${foot}</div>`;
        await transport.sendMail({ from, to, replyTo, subject, text, html, attachments: attachment ? [attachment] : undefined });
  }

  return {
    sendContact: (to, { name, email, subject, message }) =>
      send(to, `Contact : ${subject}`, `Message de ${name} <${email}> :\n\n${message}`, undefined, undefined, email),
    sendClaimReply: (to, reference, reply, url, replyTo) =>
      send(to, `Réponse à votre réclamation, commande ${reference}`, reply, url, 'Voir mes réclamations', replyTo),
    sendWelcome: (to, username, url) =>
      send(to, 'Bienvenue sur Maboutique', `Bonjour ${username}, votre inscription est validée. Bienvenue sur Maboutique !`, url, 'Accéder à mon compte'),
    sendVerification: (to, username, url) =>
      send(to, 'Confirmez votre adresse e-mail', `Bonjour ${username}, confirmez votre adresse e-mail pour activer votre compte (lien valable 24 h).`, url, 'Confirmer mon e-mail'),
    sendReset: (to, url) =>
      send(to, 'Réinitialisation du mot de passe', 'Vous avez demandé la réinitialisation de votre mot de passe (lien valable 1 h). Si ce n’est pas vous, ignorez ce message.', url, 'Choisir un nouveau mot de passe'),
    sendAlreadyRegistered: (to, url) =>
      send(to, 'Vous avez déjà un compte', 'Une inscription a été tentée avec votre adresse, qui possède déjà un compte. Si c’est vous, connectez-vous ou réinitialisez votre mot de passe.', url, 'Se connecter'),
    sendLoginCode: (to, code) =>
      send(to, 'Votre code de vérification', `Votre code : ${code} (valable 10 minutes). Ne le communiquez à personne. Si vous n’avez rien demandé, changez votre mot de passe.`),
    sendOrderPaid: (to, reference, total, url, invoice) =>
      send(to, `Commande ${reference} confirmée`, `Merci pour votre commande ${reference} d’un montant de ${total}. Votre paiement est bien reçu, nous la préparons.`, url, 'Voir ma commande', undefined, invoice),
    sendNewOrder: (to, reference, total, url) =>
      send(to, `Nouvelle commande ${reference}`, `La commande ${reference} (${total}) est payée et attend son expédition.`, url, 'Ouvrir l’administration'),
    sendOrderShipped: (to, reference, carrier, tracking, url) =>
      send(to, `Commande ${reference} expédiée`, `Votre commande ${reference} a été confiée à ${carrier}.${tracking ? ` Numéro de suivi : ${tracking}.` : ''}`, url, 'Voir ma commande'),
    sendOrderCancelled: (to, reference, total, url, credit) =>
      send(to, `Commande ${reference} annulée`, `Votre commande ${reference} est annulée. Le remboursement de ${total} est effectué sur la carte utilisée ; il apparaît sous 5 à 10 jours selon votre banque.`, url, 'Voir ma commande', undefined, credit),
    sendCancelNotice: (to, reference, total, url) =>
      send(to, `Commande ${reference} annulée par le client`, `La commande ${reference} (${total}) est annulée et remboursée : ne l’expédiez pas. Le stock a été remis à jour.`, url, 'Ouvrir l’administration'),
    sendEmailChange: (to, url) =>
      send(to, 'Confirmez votre nouvelle adresse e-mail', 'Confirmez que cette adresse devient celle de votre compte Maboutique (lien valable 1 h). Si vous n’avez rien demandé, ignorez ce message.', url, 'Confirmer la nouvelle adresse'),
    sendNotificationConfirm: (to, url) =>
      send(to, 'Confirmez cette adresse de notification', 'Confirmez que les avis de commandes et de réclamations de la boutique Maboutique doivent arriver à cette adresse (lien valable 1 h). Si vous n’attendiez pas ce message, ignorez-le.', url, 'Confirmer cette adresse'),
    sendSecurityAlert: (to, what) =>
      send(to, 'Alerte de sécurité', `${what} Si vous n’êtes pas à l’origine de cette action, réinitialisez immédiatement votre mot de passe.`),
  };
}

import './layout.js';

const $ = (id) => document.getElementById(id);
const page = document.body.dataset.page;
const params = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
// Retire immédiatement les jetons de la barre d'adresse et de l'historique (pas les rubriques de l'espace client).
if (location.hash.includes('=')) history.replaceState(null, '', location.pathname + location.search);

async function api(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erreur.'), { status: res.status, code: data.code });
  return data;
}

function show(text, type = 'error') {
  const m = $('msg');
  m.textContent = text;
  m.className = text ? `msg ${type}` : 'msg';
}

function formData(form) {
  const out = {};
  for (const el of form.elements) if (el.name) out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  return out;
}

function onSubmit(handler, id = 'form') {
  $(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try { await handler(formData(e.target), e.target); } catch (err) { show(err.message); }
    btn.disabled = false;
  });
}

function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'secondary';
  b.textContent = label;
  b.addEventListener('click', () => onClick().catch((err) => show(err.message)));
  return b;
}

// WebAuthn : le serveur échange les champs binaires en base64url.
const decode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const encode = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const withId = (list = []) => list.map((c) => ({ ...c, id: decode(c.id) }));

async function passkey(action, options) {
  if (!window.PublicKeyCredential) throw new Error('Cet appareil ne prend pas en charge les clés d’accès.');
  const publicKey = { ...options, challenge: decode(options.challenge) };
  if (action === 'create') {
    publicKey.user = { ...options.user, id: decode(options.user.id) };
    publicKey.excludeCredentials = withId(options.excludeCredentials);
  } else publicKey.allowCredentials = withId(options.allowCredentials);
  let credential;
  try {
    credential = await navigator.credentials[action]({ publicKey });
  } catch {
    throw new Error('Clé d’accès annulée ou indisponible.');
  }
  const r = credential.response;
  const response = { clientDataJSON: encode(r.clientDataJSON) };
  if (action === 'create') {
    response.attestationObject = encode(r.attestationObject);
    response.transports = r.getTransports?.() || [];
  } else {
    response.authenticatorData = encode(r.authenticatorData);
    response.signature = encode(r.signature);
  }
  return { id: credential.id, rawId: encode(credential.rawId), type: credential.type, clientExtensionResults: {}, response };
}

// Mêmes règles que validatePassword (src/security.js), qui reste seule à faire autorité.
const PASSWORD_RULES = [
  ['12 caractères minimum', (p) => p.length >= 12],
  ['Une minuscule', (p) => /\p{Ll}/u.test(p)],
  ['Une majuscule', (p) => /\p{Lu}/u.test(p)],
  ['Un chiffre', (p) => /\p{Nd}/u.test(p)],
  ['Un caractère spécial (! ? - & …)', (p) => /[^\p{L}\p{N}]/u.test(p)],
];

// Affiche les critères en direct et renvoie un contrôle à appeler avant l'envoi.
function newPassword(inputId, confirmId) {
  const input = $(inputId);
  const confirmation = $(confirmId);
  const rules = [...PASSWORD_RULES, ['Les deux mots de passe sont identiques', (p) => p !== '' && p === confirmation.value]];
  const items = rules.map(([label]) => {
    const li = document.createElement('li');
    li.textContent = label;
    $('criteria').append(li);
    return li;
  });
  const update = () => rules.forEach(([, ok], i) => items[i].classList.toggle('ok', ok(input.value)));
  input.addEventListener('input', update);
  confirmation.addEventListener('input', update);
  input.form.addEventListener('reset', () => setTimeout(update));

  return () => {
    const failed = rules.find(([, ok]) => !ok(input.value));
    if (!failed) return;
    throw new Error(failed === rules.at(-1)
      ? 'Les deux mots de passe ne correspondent pas.'
      : `Mot de passe trop faible. Critère manquant : ${failed[0].toLowerCase()}.`);
  };
}

async function loadProviders(verb = 'Continuer') {
  const box = $('providers');
  const list = await api('/api/providers').catch(() => []);
  $('sep').hidden = list.length === 0;
  for (const p of list) {
    const a = document.createElement('a');
    a.className = 'btn secondary';
    a.href = `/api/oauth/${encodeURIComponent(p.name)}/start`;
    a.textContent = `${verb} avec ${p.label}`;
    box.append(a);
  }
}

const OAUTH_ERRORS = {
  oauth: 'La connexion via le fournisseur a échoué.',
  noemail: 'Le fournisseur n’a pas fourni d’adresse e-mail confirmée.',
  provider: 'Fournisseur non disponible.',
  exists: 'Un compte existe déjà avec cet e-mail : connectez-vous puis liez ce fournisseur depuis votre profil.',
  link: 'Impossible de lier ce compte (déjà utilisé ou session expirée).',
};

const METHODS = { passkey: 'clé d’accès', email: 'code par e-mail' };
const PENDING_CODE = 'Un code vous a déjà été envoyé : saisissez le dernier reçu (valable 10 minutes).';

const pages = {
  async login() {
    loadProviders('Se connecter');
    $('remember').checked = fragment.get('remember') === '1';
    $('providers').addEventListener('click', (e) => {
      if (e.target.tagName === 'A') e.target.search = $('remember').checked ? 'remember=1' : '';
    });
    let mfaToken = fragment.get('mfa');
    const signIn = async (proofData) => {
      await api('/api/login/2fa', 'POST', { mfaToken, ...proofData, remember: $('remember').checked });
      location.href = '/profile.html';
    };
    const sendCode = async (resend) => {
      const { sent } = await api('/api/login/2fa/email', 'POST', { mfaToken, resend });
      $('sendCode').textContent = 'Renvoyer un code';
      show(sent ? 'Code envoyé par e-mail (valable 10 minutes).' : PENDING_CODE, 'ok');
      $('code').focus();
    };
    const askCode = async () => {
      $('form').hidden = true;
      $('mfaForm').hidden = false;
      const { methods } = await api('/api/login/2fa/options', 'POST', { mfaToken });
      $('usePasskey').hidden = !methods.includes('passkey');
      // Sans clé d'accès, le code part tout de suite.
      if (!methods.includes('passkey')) await sendCode(false);
    };
    const act = (id, fn) => $(id).addEventListener('click', () => fn().catch((err) => show(err.message)));
    act('usePasskey', async () => {
      const options = await api('/api/login/2fa/passkey', 'POST', { mfaToken });
      await signIn({ passkey: await passkey('get', options) });
    });
    act('sendCode', () => sendCode(true));
    if (mfaToken) askCode().catch((err) => show(err.message));
    if (params.get('error')) show(OAUTH_ERRORS[params.get('error')] || 'Erreur.');

    onSubmit(async (d) => {
      $('resend').hidden = true;
      try {
        const r = await api('/api/login', 'POST', d);
        if (r.mfaRequired) { mfaToken = r.mfaToken; show(''); await askCode(); return; }
        location.href = '/profile.html';
      } catch (err) {
        if (err.code === 'unverified') $('resend').hidden = false;
        throw err;
      }
    });
    onSubmit((d) => signIn({ code: d.code.trim() }), 'mfaForm');
    $('resend').addEventListener('click', async () => {
      const r = await api('/api/resend-verification', 'POST', { email: $('email').value }).catch((e) => ({ message: e.message }));
      show(r.message, 'ok');
    });
  },

  async register() {
    loadProviders();
    const checkPassword = newPassword('password', 'passwordConfirm');
    onSubmit(async (d) => {
      checkPassword();
      const r = await api('/api/register', 'POST', d);
      $('form').hidden = true;
      show(r.message, 'ok');
    });
  },

  async verify() {
    onSubmit(async (d) => {
      await api('/api/verify', 'POST', { token: fragment.get('token'), password: d.password });
      $('form').hidden = true;
      show('Adresse e-mail confirmée. Vous pouvez vous connecter.', 'ok');
    });
  },

  async email() {
    // La même page confirme l'adresse de notification d'un administrateur.
    const notify = fragment.get('notify') === '1';
    if (notify) {
      document.querySelector('h1').textContent = 'E-mail de notification';
      $('form').querySelector('p').textContent = 'Les avis de commandes et de réclamations arriveront à cette adresse.';
      $('secret').remove();
    }
    onSubmit(async (d) => {
      await api(notify ? '/api/notification-email/confirm' : '/api/email/confirm', 'POST',
        { token: fragment.get('token'), password: d.password });
      $('form').hidden = true;
      show(notify ? 'Adresse de notification enregistrée.' : 'Adresse e-mail modifiée. Connectez-vous avec la nouvelle adresse.', 'ok');
    });
  },

  async forgot() {
    onSubmit(async (d) => show((await api('/api/forgot', 'POST', d)).message, 'ok'));
  },

  async reset() {
    const checkPassword = newPassword('password', 'passwordConfirm');
    onSubmit(async (d) => {
      checkPassword();
      await api('/api/reset', 'POST', { token: fragment.get('token'), password: d.password });
      $('form').hidden = true;
      show('Mot de passe modifié. Vous pouvez vous connecter.', 'ok');
    });
  },

  async profile() {
    let me;
    try { me = await api('/api/me'); } catch { location.href = '/login.html'; return; }
    const providers = await api('/api/providers').catch(() => []);
    // Mot de passe et second facteur demandés pour les actions sensibles.
    let assertion;
    const status = (text, type) => {
      $('confirmError').textContent = text;
      $('confirmError').className = type ? `msg ${type}` : 'hint';
    };
    $('confirmPasskey').addEventListener('click', async () => {
      if (!$('confirmPassword').reportValidity()) return;
      status('');
      try {
        assertion = await passkey('get', await api('/api/me/2fa/passkey', 'POST'));
        $('confirmDialog').close('ok');
      } catch (err) { status(err.message, 'error'); }
    });
    const sendCode = async (resend) => {
      $('confirmSendCode').disabled = true;
      status('Envoi du code…');
      try {
        const { sent } = await api('/api/me/2fa/email-code', 'POST', { resend });
        $('confirmSendCode').textContent = 'Renvoyer un code';
        status(sent ? `Code envoyé à ${me.email} (valable 10 minutes).` : PENDING_CODE, 'ok');
      } catch (err) {
        status(err.message, 'error');
      } finally {
        $('confirmSendCode').disabled = false;
      }
    };
    $('confirmSendCode').addEventListener('click', () => sendCode(true));
    // Un mot de passe déjà saisi dans la page n'est pas redemandé par la fenêtre.
    const proof = (password) => new Promise((resolve, reject) => {
      const dialog = $('confirmDialog');
      const askPassword = me.hasPassword && !password;
      $('passwordProof').hidden = !askPassword;
      $('confirmPassword').required = askPassword;
      $('confirmPassword').value = '';
      $('confirmCode').value = '';
      const hasPasskey = me.mfaMethods.includes('passkey');
      $('confirmPasskey').hidden = !hasPasskey;
      $('confirmSendCode').textContent = 'Envoyer un code par e-mail';
      status(hasPasskey ? 'Utilisez votre clé d’accès, ou demandez un code par e-mail.' : '');
      if (!hasPasskey) sendCode(false);
      assertion = undefined;
      // Échap ne modifie pas returnValue : on le vide avant chaque ouverture.
      dialog.returnValue = '';
      dialog.addEventListener('close', () => {
        const values = { password: password || $('confirmPassword').value, code: $('confirmCode').value.trim(), passkey: assertion };
        $('confirmPassword').value = '';
        // Message vide : une annulation n'affiche rien.
        if (dialog.returnValue === 'ok') resolve(values); else reject(new Error(''));
      }, { once: true });
      show('');
      dialog.showModal();
    });

    const renderAdmins = (list) => $('adminList').replaceChildren(...list.map((a) => {
      const li = document.createElement('li');
      li.append(`${a.email}${a.account ? '' : ' (compte à créer)'}${a.fixed ? ' · défini sur le serveur' : ''} `);
      if (!a.fixed && a.email !== me.email) {
        li.append(button('Retirer', async () => {
          renderAdmins(await api(`/api/admin/admins/${encodeURIComponent(a.id)}`, 'DELETE', await proof()));
          show('Administrateur retiré.', 'ok');
        }));
      }
      return li;
    }));

    const render = (u) => {
      me = u;
      const rows = [
        ['Nom de profil', u.username],
        ['Prénom', u.firstName],
        ['Nom', u.lastName],
        ['E-mail', u.email + (u.emailVerified ? ' ✔' : ' (non confirmé)')],
        ['Connexion', [u.hasPassword && 'mot de passe', ...u.providers].filter(Boolean).join(', ')],
        ['Double authentification', u.mfaMethods.map((m) => METHODS[m]).join(', ')],
        ['Inscrit le', u.createdAt.slice(0, 10).split('-').reverse().join('/')],
      ];
      const dl = $('info');
      dl.replaceChildren();
      for (const [k, v] of rows) {
        const dt = document.createElement('dt'); dt.textContent = k;
        const dd = document.createElement('dd'); dd.textContent = v || '—';
        dl.append(dt, dd);
      }
      for (const el of $('form').elements) if (el.name) el.value = u[el.name] || '';
      $('notifyEmail').value = u.notificationEmail || '';

      $('currentPasswordBox').hidden = !u.hasPassword;
      $('completeForm').hidden = !u.needsCompletion;
      $('space').classList.toggle('incomplete', u.needsCompletion);
      document.dispatchEvent(new CustomEvent('me', { detail: u }));

      $('passkeys').replaceChildren(...u.passkeys.map((k) => {
        const li = document.createElement('li');
        li.append(`Clé d’accès ajoutée le ${k.createdAt.slice(0, 10).split('-').reverse().join('/')} `,
          button('Supprimer', () => change(`/api/me/passkeys/${encodeURIComponent(k.id)}`, 'DELETE', 'Clé supprimée.')));
        return li;
      }));
      const links = $('links');
      links.replaceChildren();
      for (const p of providers) {
        const linked = u.providers.includes(p.name);
        links.append(button(`${linked ? 'Délier' : 'Lier'} ${p.label}`, async () => {
          if (linked) {
            await api(`/api/me/identities/${p.name}`, 'DELETE', await proof());
            render(await api('/api/me'));
          } else {
            location.href = (await api(`/api/oauth/${p.name}/link`, 'POST', await proof())).url;
          }
        }));
      }
    };
    const change = async (path, method, message) => {
      await api(path, method, await proof());
      render(await api('/api/me'));
      show(message, 'ok');
    };
    render(me);
    if (!me.needsCompletion && me.isAdmin)  api('/api/admin/admins').then(renderAdmins).catch((err) => show(err.message));

    const act = (id, fn) => $(id).addEventListener('click', () => fn().catch((err) => show(err.message)));

    onSubmit(async (d, form) => {
      const r = await api('/api/me/email', 'POST', { ...(await proof()), email: d.email });
      form.reset();
      show(r.message, 'ok');
    }, 'emailForm');

    onSubmit(async (d) => {
      const r = await api('/api/me/notification-email', 'POST', { ...(await proof()), email: d.email });
      render(await api('/api/me'));
      show(r.message, 'ok');
    }, 'notifyForm');

    onSubmit(async (d, form) => {
      renderAdmins(await api('/api/admin/admins', 'POST', { ...(await proof()), email: d.email }));
      form.reset();
      show('Administrateur ajouté.', 'ok');
    }, 'adminForm');

    onSubmit(async (d) => {
      render(await api('/api/me/complete', 'POST', d));
      show('Inscription terminée.', 'ok');
    }, 'completeForm');
    onSubmit(async (d) => { render(await api('/api/me', 'PATCH', d)); show('Profil mis à jour.', 'ok'); });
    const checkPassword = newPassword('newPassword', 'newPasswordConfirm');
    onSubmit(async (d, form) => {
      if (me.hasPassword && !d.currentPassword) throw new Error('Saisissez votre ancien mot de passe.');
      checkPassword();
      await api('/api/me/password', 'POST', { ...(await proof(d.currentPassword)), newPassword: d.newPassword });
      form.reset();
      show('Mot de passe modifié.', 'ok');
    }, 'passwordForm');

    act('addPasskey', async () => {
      const options = await api('/api/me/passkeys/setup', 'POST', await proof());
      const response = await passkey('create', options);
      await api('/api/me/passkeys', 'POST', { response });
      render(await api('/api/me'));
      show('Clé d’accès ajoutée.', 'ok');
    });

    act('logout', async () => { await api('/api/logout', 'POST'); location.href = '/login.html'; });
    act('logoutAll', async () => { await api('/api/logout-all', 'POST'); location.href = '/login.html'; });
    act('delete', async () => {
      if (!confirm('Supprimer définitivement votre compte et vos données ?')) return;
      await api('/api/me', 'DELETE', await proof());
      location.href = '/login.html';
    });
  },
};

pages[page]?.();

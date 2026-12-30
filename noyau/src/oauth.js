import { createHash } from 'node:crypto';

// Chaque fournisseur retourne { id, email, emailVerified, name } à partir du code d'autorisation.
const request = async (url, options = {}) => {
  const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
const bearer = (token) => ({ headers: { Authorization: `Bearer ${token}` } });

export function buildProviders(env, baseUrl) {
  const redirect = (p) => `${baseUrl}/api/oauth/${p}/callback`;
  const all = {
    google: {
      label: 'Google',
      id: env.GOOGLE_CLIENT_ID,
      secret: env.GOOGLE_CLIENT_SECRET,
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scope: 'openid email profile',
      async profile(token) {
        const u = await request('https://openidconnect.googleapis.com/v1/userinfo', bearer(token));
        // Google ne fait autorité que sur Gmail et les domaines Workspace (hd).
        const authoritative = u.email_verified === true && (/@gmail\.com$/i.test(u.email) || !!u.hd);
        return { id: u.sub, email: u.email, emailVerified: u.email_verified === true, authoritative, name: u.name, given: u.given_name, family: u.family_name };
      },
    },
    facebook: {
      label: 'Facebook',
      id: env.FACEBOOK_CLIENT_ID,
      secret: env.FACEBOOK_CLIENT_SECRET,
      authUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
      tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
      scope: 'email public_profile',
      async profile(token) {
        const u = await request('https://graph.facebook.com/v21.0/me?fields=id,name,first_name,last_name,email', bearer(token));
        // Facebook ne renvoie que des e-mails confirmés.
        return { id: u.id, email: u.email, emailVerified: !!u.email, name: u.name, given: u.first_name, family: u.last_name };
      },
    },
    github: {
      label: 'GitHub',
      id: env.GITHUB_CLIENT_ID,
      secret: env.GITHUB_CLIENT_SECRET,
      authUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      scope: 'read:user user:email',
      async profile(token) {
        const h = { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'maboutique-site' } };
        const u = await request('https://api.github.com/user', h);
        const emails = await request('https://api.github.com/user/emails', h);
        const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified);
        return { id: String(u.id), email: primary?.email, emailVerified: !!primary, name: u.name || u.login };
      },
    },
  };

  const enabled = Object.fromEntries(Object.entries(all).filter(([, p]) => p.id && p.secret));

  return {
    has: (name) => Object.hasOwn(enabled, name),
    list: () => Object.entries(enabled).map(([name, p]) => ({ name, label: p.label })),

    authorizeUrl(name, state, verifier) {
      const p = enabled[name];
      const q = new URLSearchParams({
        client_id: p.id, redirect_uri: redirect(name), response_type: 'code', scope: p.scope, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      });
      return `${p.authUrl}?${q}`;
    },

    async exchange(name, code, verifier) {
      const p = enabled[name];
      const body = new URLSearchParams({
        client_id: p.id, client_secret: p.secret, code, code_verifier: verifier,
        redirect_uri: redirect(name), grant_type: 'authorization_code',
      });
      const t = await request(p.tokenUrl, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      if (!t.access_token) throw new Error('no access token');
      return p.profile(t.access_token);
    },
  };
}

import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (v) => createHash('sha256').update(v).digest('hex');

export function createPasswords(vault) {
  const derive = (password, salt) => scryptAsync(vault.pepper(password), salt, 64, SCRYPT);
  const dummySalt = randomBytes(16);

  return {
    async hash(password) {
      const salt = randomBytes(16);
      return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`;
    },
    // Calcule toujours un hash, même pour un compte inexistant, contre l'énumération par timing.
    async verify(password, stored) {
      if (!stored) {
        await derive(password, dummySalt);
        return false;
      }
      const [, salt, key] = stored.split('$');
      return timingSafeEqual(await derive(password, Buffer.from(salt, 'base64')), Buffer.from(key, 'base64'));
    },
  };
}

export function validatePassword(pw, ...personal) {
  if (typeof pw !== 'string') return 'Mot de passe invalide.';
  if (pw.length < 12) return 'Le mot de passe doit contenir au moins 12 caractères.';
  if (pw.length > 128) return 'Le mot de passe est trop long (128 max).';
  if (new Set(pw).size < 5) return 'Le mot de passe est trop simple.';
  // Règles reprises dans public/app.js (liste affichée pendant la saisie).
  if (![/\p{Ll}/u, /\p{Lu}/u, /\p{Nd}/u, /[^\p{L}\p{N}]/u].every((re) => re.test(pw))) {
    return 'Le mot de passe doit contenir une minuscule, une majuscule, un chiffre et un caractère spécial.';
  }
  const low = pw.toLowerCase();
  if (personal.some((p) => p && p.length >= 4 && low.includes(p.toLowerCase()))) {
    return 'Le mot de passe ne doit pas contenir votre e-mail ou votre nom de profil.';
  }
  return null;
}

// Have I Been Pwned (k-anonymat) : seuls 5 caractères du SHA-1 sortent du serveur.
export async function isPwnedPassword(password) {
  const h = createHash('sha1').update(password).digest('hex').toUpperCase();
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    return (await res.text()).split('\n').some((line) => {
      const [suffix, count] = line.trim().split(':');
      return suffix === h.slice(5) && Number(count) > 0;
    });
  } catch {
    return false; // service indisponible : ne pas bloquer les inscriptions
  }
}

export function cleanString(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

// Volontairement strict : interdit les listes d'adresses et la syntaxe « Nom <adresse> ».
export const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,30}$/;

// Compteurs en mémoire (suffisant pour une instance unique), taille bornée.
export function createThrottle({ windowMs, max }) {
  const hits = new Map();
  const get = (key) => {
    const h = hits.get(key);
    return h && h.reset > Date.now() ? h : null;
  };
  return {
    blocked: (key) => (get(key)?.n ?? 0) >= max,
    hit(key) {
      let h = get(key);
      if (!h) {
        if (hits.size >= 10_000) hits.delete(hits.keys().next().value);
        hits.set(key, (h = { n: 0, reset: Date.now() + windowMs }));
      }
      return ++h.n <= max;
    },
    // Efface aussi les compteurs « clé|adresse » rattachés à la clé.
    reset(key) {
      for (const k of hits.keys()) if (k === key || k.startsWith(`${key}|`)) hits.delete(k);
    },
  };
}

// Un abonné IPv6 dispose d'au moins un /64 : on compte par préfixe, pas par adresse.
export function ipKey(ip = '') {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    groups.push(...Array(Math.max(0, 8 - groups.length - end.length)).fill('0'), ...end);
  }
  return groups.slice(0, 4).join(':');
}

export function rateLimit(options) {
  const throttle = createThrottle(options);
  return (req, res, next) =>
    throttle.hit(ipKey(req.ip)) ? next() : res.status(429).json({ error: 'Trop de tentatives, réessayez plus tard.' });
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

// La clé maître n'est jamais stockée avec la base : une copie de la base seule est inexploitable.
export function createVault(masterKeyB64) {
  const master = Buffer.from((masterKeyB64 || '').trim(), 'base64');
  if (master.length !== 32) throw new Error('DATA_KEY absente ou invalide (32 octets en base64 attendus).');
  const derive = (label) => Buffer.from(hkdfSync('sha256', master, 'maboutique', label, 32));
  const encKey = derive('encryption');
  const idxKey = derive('blind-index');
  const pepperKey = derive('password-pepper');

  return {
    encrypt(text, context) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', encKey, iv);
      c.setAAD(Buffer.from(context));
      const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return `v1.${Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url')}`;
    },
    decrypt(blob, context) {
      const raw = Buffer.from(blob.slice(3), 'base64url');
      const d = createDecipheriv('aes-256-gcm', encKey, raw.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(Buffer.from(context));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
    },
    // Index déterministe pour rechercher une valeur sans la stocker en clair.
    index: (value) => createHmac('sha256', idxKey).update(value.toLowerCase()).digest('hex'),
    pepper: (password) => createHmac('sha256', pepperKey).update(password.normalize('NFKC')).digest(),
  };
}

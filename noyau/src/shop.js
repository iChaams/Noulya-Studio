import express from 'express';
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { cleanString } from './security.js';

export const CATEGORIES = {
  nouveautes: 'Nouveautés', collections: 'Collections', accessoires: 'Accessoires',
};
// Matière commune à tous les articles : seule la finition (champ « material ») varie.
export const MATERIAL = 'Matière à préciser';
export const FINISHES = { standard: 'Standard', premium: 'Premium' };
const ORDERS = { new: 'id DESC', 'price-asc': 'price_cents, id DESC', 'price-desc': 'price_cents DESC, id DESC' };
const PAGE_SIZE = 12;
const MAX_IMAGES = 8;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const UPLOAD_PATH = /^\/api\/admin\/products\/\d+\/images$/;

// Le type est déduit du contenu, jamais de ce qu'annonce le client.
function imageType(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const normalize = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('’', '\'');
const toId = (v) => (/^\d{1,9}$/.test(v) ? Number(v) : 0);

export function mountShop(app, { db, env, mediaDir, requireAdmin, uploadLimit, fail }) {
  const dir = resolve(mediaDir);
  const sql = (s) => db.prepare(s);
  const q = {
    product: sql('SELECT * FROM products WHERE id = ?'),
    all: sql('SELECT * FROM products ORDER BY id DESC'),
    insert: sql(`INSERT INTO products (name, category, material, stones, description, price_cents, stock, featured, search)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: sql(`UPDATE products SET name = ?, category = ?, material = ?, stones = ?, description = ?, price_cents = ?,
      stock = ?, featured = ?, search = ? WHERE id = ?`),
    delete: sql('DELETE FROM products WHERE id = ?'),
    images: sql('SELECT id, file FROM product_images WHERE product_id = ? ORDER BY id'),
    image: sql('SELECT * FROM product_images WHERE id = ?'),
    addImage: sql('INSERT INTO product_images (product_id, file) VALUES (?, ?)'),
    delImage: sql('DELETE FROM product_images WHERE id = ?'),
    sizes: sql('SELECT size, stock FROM product_sizes WHERE product_id = ? ORDER BY rowid'),
    addSize: sql('INSERT INTO product_sizes (product_id, size, stock) VALUES (?, ?, ?)'),
    delSizes: sql('DELETE FROM product_sizes WHERE product_id = ?'),
    stocked: sql('SELECT DISTINCT category FROM products'),
  };

  const view = (p) => ({
    id: p.id, name: p.name, category: p.category, material: p.material, stones: p.stones,
    description: p.description, price: p.price_cents, stock: p.stock, featured: !!p.featured,
    images: q.images.all(p.id).map((i) => ({ id: i.id, url: `/api/media/${i.file}` })),
    sizes: q.sizes.all(p.id),
  });
  const found = (req) => q.product.get(toId(req.params.id)) || fail(404, 'Produit introuvable.');

  const validStock = (n) => Number.isInteger(n) && n >= 0 && n <= 100_000;

  function readSizes(list = []) {
    if (!Array.isArray(list) || list.length > 30) fail(400, 'Tailles invalides.');
    const sizes = list.map((s) => ({ size: cleanString(s?.size, 20), stock: s?.stock }));
    if (!sizes.every((s) => /^[\p{L}\p{N} ./-]{1,10}$/u.test(s.size) && validStock(s.stock))
      || new Set(sizes.map((s) => s.size)).size !== sizes.length) fail(400, 'Tailles invalides.');
    return sizes;
  }

  function saveSizes(id, sizes) {
    q.delSizes.run(id);
    for (const s of sizes) q.addSize.run(id, s.size, s.stock);
  }

  function readProduct(b) {
    const p = {
      name: cleanString(b.name, 120),
      category: cleanString(b.category, 30),
      material: cleanString(b.material, 30),
      stones: cleanString(b.stones, 120),
      // cleanString retire aussi les sauts de ligne : on nettoie ligne par ligne.
      description: String(typeof b.description === 'string' ? b.description : '')
        .slice(0, 4000).split('\n').map((l) => cleanString(l, 4000)).join('\n').trim(),
    };
    const { price } = b;
    // Avec des tailles, le stock du produit est la somme des stocks par taille.
    const sizes = readSizes(b.sizes);
    const stock = sizes.length ? sizes.reduce((sum, s) => sum + s.stock, 0) : b.stock;
    if (!p.name) fail(400, 'Nom requis.');
    if (!Object.hasOwn(CATEGORIES, p.category)) fail(400, 'Catégorie invalide.');
    if (p.material && !Object.hasOwn(FINISHES, p.material)) fail(400, 'Finition invalide.');
    if (!Number.isInteger(price) || price < 1 || price > 100_000_000) fail(400, 'Prix invalide.');
    if (!validStock(stock)) fail(400, 'Stock invalide.');
    const search = normalize(
      [p.name, CATEGORIES[p.category], MATERIAL, FINISHES[p.material] || '', p.stones, p.description].join(' '));
    const fields = [p.name, p.category, p.material, p.stones, p.description, price, stock,
      b.featured === true ? 1 : 0, search];
    return { fields, sizes };
  }

  const removeFiles = (images) =>
    Promise.all(images.map((i) => unlink(join(dir, i.file)).catch((e) => console.error('media', e.code))));

  // « menu » : catégories ayant au moins une annonce, seules affichées dans l'en-tête.
  app.get('/api/shop/config', (req, res) =>
    res.json({
      categories: CATEGORIES, material: MATERIAL, finishes: FINISHES, adsPreview: env.ADS_PREVIEW === 'true',
      menu: q.stocked.all().map((p) => p.category),
      showcase: env.SHOWCASE === 'true',
    }));

  app.get('/api/products', (req, res) => {
    const text = (k, max = 80) => cleanString(req.query[k], max);
    const where = ['1'];
    const args = [];
    const add = (clause, value) => { where.push(clause); args.push(value); };

    for (const word of normalize(text('q')).split(/\s+/).filter(Boolean).slice(0, 8)) {
      add("search LIKE ? ESCAPE '\\'", `%${word.replace(/[\\%_]/g, '\\$&')}%`);
    }
    if (text('category')) add('category = ?', text('category'));
    if (text('material')) add('material = ?', text('material'));
    if (/^\d{1,7}$/.test(text('min'))) add('price_cents >= ?', Number(text('min')) * 100);
    if (/^\d{1,7}$/.test(text('max'))) add('price_cents <= ?', Number(text('max')) * 100);
    if (req.query.featured === '1') where.push('featured = 1');
    const byIds = req.query.ids !== undefined;
    if (byIds) {
      const ids = text('ids', 500).split(',').map(toId).slice(0, 50);
      where.push(`id IN (${ids.map(() => '?').join(',')})`);
      args.push(...ids);
    }

    const filter = where.join(' AND ');
    const total = sql(`SELECT COUNT(*) AS n FROM products WHERE ${filter}`).get(...args).n;
    const size = byIds ? 50 : PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, toId(text('page'))));
    const order = Object.hasOwn(ORDERS, text('sort')) ? ORDERS[text('sort')] : ORDERS.new;
    const rows = sql(`SELECT * FROM products WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, size, (page - 1) * size);
    res.json({ items: rows.map(view), total, page, pages });
  });

  app.get('/api/products/:id', (req, res) => res.json(view(found(req))));

  app.get('/api/media/:name', async (req, res, next) => {
    if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(req.params.name)) fail(404, 'Introuvable.');
    // Un lien symbolique glissé dans le dossier publié ne doit pas exposer d'autres fichiers.
    const info = await lstat(join(dir, req.params.name)).catch(() => null);
    if (!info?.isFile()) fail(404, 'Introuvable.');
    const headers = { 'Cache-Control': 'public, max-age=31536000, immutable' };
    res.sendFile(req.params.name, { root: dir, cacheControl: false, headers }, (err) => {
      if (err && !res.headersSent) next(Object.assign(err, { status: 404 }));
    });
  });

  app.get('/api/admin/products', requireAdmin, (req, res) => res.json(q.all.all().map(view)));

  app.post('/api/admin/products', requireAdmin, (req, res) => {
    const { fields, sizes } = readProduct(req.body);
    const id = q.insert.run(...fields).lastInsertRowid;
    saveSizes(id, sizes);
    res.status(201).json(view(q.product.get(id)));
  });

  app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
    const p = found(req);
    const { fields, sizes } = readProduct(req.body);
    q.update.run(...fields, p.id);
    saveSizes(p.id, sizes);
    res.json(view(q.product.get(p.id)));
  });

  app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
    const p = found(req);
    const images = q.images.all(p.id);
    q.delete.run(p.id);
    await removeFiles(images);
    res.json({ ok: true });
  });

  // Le corps volumineux n'est lu qu'après le contrôle des droits.
  app.post('/api/admin/products/:id/images', uploadLimit, requireAdmin, express.json({ limit: '3mb' }), async (req, res) => {
    const p = found(req);
    const data = typeof req.body?.data === 'string' ? Buffer.from(req.body.data, 'base64') : Buffer.alloc(0);
    const type = imageType(data);
    if (!type || data.length > MAX_IMAGE_BYTES) fail(400, 'Image invalide (JPEG, PNG ou WebP, 2 Mo maximum).');
    const file = `${randomBytes(16).toString('hex')}.${type}`;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, file), data, { mode: 0o600, flag: 'wx' });
    // Contrôle après l'écriture, sans attente jusqu'à l'insertion.
    if (!q.product.get(p.id) || q.images.all(p.id).length >= MAX_IMAGES) {
      await removeFiles([{ file }]);
      fail(400, `${MAX_IMAGES} photos maximum par produit.`);
    }
    q.addImage.run(p.id, file);
    res.status(201).json(view(q.product.get(p.id)));
  });

  app.delete('/api/admin/images/:id', requireAdmin, async (req, res) => {
    const image = q.image.get(toId(req.params.id)) || fail(404, 'Photo introuvable.');
    q.delImage.run(image.id);
    await removeFiles([image]);
    res.json(view(q.product.get(image.product_id)));
  });
}

// Publication du catalogue : le test écrit les annonces publiées dans un dossier que la production lit en lecture seule.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PRODUCT = ['id', 'name', 'category', 'material', 'stones', 'description', 'price_cents', 'stock', 'featured', 'search'];
const FILE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export function publishedProducts(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'catalogue.json'), 'utf8')).products;
  } catch (e) {
    // Fichier illisible : on échoue plutôt que d'effacer le catalogue en ligne.
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

function writeCatalogue(mediaDir, dir, products) {
  const media = join(dir, 'media');
  mkdirSync(media, { recursive: true, mode: 0o700 });
  const files = new Set(products.flatMap((p) => p.images));
  for (const file of files) {
    if (!existsSync(join(media, file))) {
      copyFileSync(join(mediaDir, file), join(media, `${file}.tmp`));
      renameSync(join(media, `${file}.tmp`), join(media, file));
    }
  }
  writeFileSync(join(dir, 'catalogue.tmp'), JSON.stringify({ products }), { mode: 0o600 });
  renameSync(join(dir, 'catalogue.tmp'), join(dir, 'catalogue.json'));
  // Les photos retirées du catalogue ne restent pas publiées.
  for (const file of readdirSync(media)) if (!files.has(file)) unlinkSync(join(media, file));
}

function snapshot(db, id) {
  const rows = (sql) => db.prepare(sql).all(id);
  const [product] = rows('SELECT * FROM products WHERE id = ?');
  if (!product) return null;
  product.images = rows('SELECT file FROM product_images WHERE product_id = ? ORDER BY id').map((i) => i.file);
  product.sizes = rows('SELECT size, stock FROM product_sizes WHERE product_id = ? ORDER BY rowid');
  return product;
}

const signature = (p) =>
  JSON.stringify([PRODUCT.map((k) => p[k]), p.images, p.sizes.map((s) => [s.size, s.stock])]);

// « ids » : annonces en production ; « changed » : celles modifiées ici depuis leur publication.
export function publicationState(db, dir) {
  const published = publishedProducts(dir);
  const changed = published.filter((p) => {
    const current = snapshot(db, p.id);
    return current && signature(current) !== signature(p);
  });
  return { ids: published.map((p) => p.id), changed: changed.map((p) => p.id) };
}

export function publishProduct(db, mediaDir, dir, id) {
  const product = snapshot(db, id);
  if (!product) return false;
  const others = publishedProducts(dir).filter((p) => p.id !== id);
  writeCatalogue(mediaDir, dir, [...others, product].sort((a, b) => a.id - b.id));
  return true;
}

export function unpublishProduct(mediaDir, dir, id) {
  const products = publishedProducts(dir);
  if (products.some((p) => p.id === id)) writeCatalogue(mediaDir, dir, products.filter((p) => p.id !== id));
}

function replaceCatalogue(db, products) {
  const insert = db.prepare(`INSERT INTO products (${PRODUCT.join(', ')}) VALUES (${PRODUCT.map(() => '?').join(', ')})`);
  const image = db.prepare('INSERT INTO product_images (product_id, file) VALUES (?, ?)');
  const size = db.prepare('INSERT INTO product_sizes (product_id, size, stock) VALUES (?, ?, ?)');
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM products');
    for (const p of products) {
      insert.run(...PRODUCT.map((k) => p[k]));
      for (const file of p.images) if (FILE.test(file)) image.run(p.id, file);
      for (const s of p.sizes) size.run(p.id, s.size, s.stock);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Recharge le catalogue publié quand il change ; en cas d'erreur, l'ancien reste en ligne.
export function followCatalogue(db, dir, interval = 10_000) {
  let seen;
  const load = () => {
    try {
      const path = join(dir, 'catalogue.json');
      const { mtimeMs, ino } = statSync(path);
      const version = `${ino}:${mtimeMs}`;
      if (version === seen) return;
      replaceCatalogue(db, JSON.parse(readFileSync(path, 'utf8')).products);
      seen = version;
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('catalogue', e.message);
    }
  };
  load();
  setInterval(load, interval).unref();
  return load;
}

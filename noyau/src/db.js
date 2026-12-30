import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path, tarifs) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;

    CREATE TABLE IF NOT EXISTS users (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      email_idx         TEXT NOT NULL UNIQUE,
      email_enc         TEXT NOT NULL,
      email_verified    INTEGER NOT NULL DEFAULT 0,
      password_hash     TEXT,
      username          TEXT NOT NULL UNIQUE COLLATE NOCASE,
      profile_enc       TEXT NOT NULL,
      terms_accepted_at TEXT,
      created_at        TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS identities (
      provider    TEXT NOT NULL,
      subject_idx TEXT NOT NULL,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (provider, subject_idx)
    );

    CREATE TABLE IF NOT EXISTS tokens (
      hash       TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type       TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      hash       TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      last_seen  INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS passkeys (
      id         TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key BLOB NOT NULL,
      counter    INTEGER NOT NULL,
      transports TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      hash         TEXT PRIMARY KEY,
      provider     TEXT NOT NULL,
      verifier     TEXT NOT NULL,
      link_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      expires_at   INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      category    TEXT NOT NULL,
      material    TEXT NOT NULL,
      stones      TEXT NOT NULL,
      description TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      stock       INTEGER NOT NULL,
      featured    INTEGER NOT NULL DEFAULT 0,
      search      TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      file       TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS product_sizes (
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      size       TEXT NOT NULL,
      stock      INTEGER NOT NULL,
      PRIMARY KEY (product_id, size)
    );

    CREATE TABLE IF NOT EXISTS reservations (
      username   TEXT PRIMARY KEY COLLATE NOCASE,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shipping_methods (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      name            TEXT NOT NULL,
      description     TEXT NOT NULL,
      price_cents     INTEGER NOT NULL,
      free_from_cents INTEGER,
      relay           INTEGER NOT NULL DEFAULT 0,
      active          INTEGER NOT NULL DEFAULT 1,
      -- « fr » : France, « eu » : autres pays livrés, « all » : partout.
      zone            TEXT NOT NULL DEFAULT 'fr'
    );

    -- Conservées même si le compte est supprimé (obligation comptable).
    CREATE TABLE IF NOT EXISTS orders (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
      status         TEXT NOT NULL DEFAULT 'pending',
      subtotal_cents INTEGER NOT NULL,
      shipping_name  TEXT NOT NULL,
      shipping_cents INTEGER NOT NULL,
      total_cents    INTEGER NOT NULL,
      data_enc       TEXT NOT NULL,
      stripe_session TEXT,
      tracking       TEXT NOT NULL DEFAULT '',
      expires_at     INTEGER NOT NULL,
      paid_at        TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Factures et avoirs : jamais modifiés ni supprimés (10 ans).
    CREATE TABLE IF NOT EXISTS invoices (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      number   TEXT NOT NULL UNIQUE,
      kind     TEXT NOT NULL,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      data_enc TEXT NOT NULL,
      UNIQUE (order_id, kind)
    );

    CREATE TABLE IF NOT EXISTS claims (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      data_enc   TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wishlist (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      data_enc   TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      is_billing INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS admin_emails (
      email_idx  TEXT PRIMARY KEY,
      email_enc  TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notify_emails (
      user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email_enc   TEXT,
      pending_enc TEXT,
      hash        TEXT UNIQUE,
      expires_at  INTEGER
    );

    CREATE TABLE IF NOT EXISTS email_changes (
      user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      hash       TEXT NOT NULL UNIQUE,
      email_enc  TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL,
      name       TEXT NOT NULL,
      size       TEXT NOT NULL,
      unit_cents INTEGER NOT NULL,
      qty        INTEGER NOT NULL
    );
  `);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('addresses') WHERE name = 'is_billing'").get()) {
    db.exec(`
      ALTER TABLE addresses ADD COLUMN is_billing INTEGER NOT NULL DEFAULT 0;
      UPDATE addresses SET is_billing = is_default;
    `);
  }
  // Ancienne application d'authentification : secrets effacés, et sessions ouvertes sans 2FA fermées.
  if (db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'totp_enc'").get()) {
    db.exec(`
      BEGIN;
      ALTER TABLE users DROP COLUMN totp_enc;
      ALTER TABLE users DROP COLUMN totp_pending_enc;
      ALTER TABLE users DROP COLUMN totp_last_step;
      DROP TABLE IF EXISTS recovery_codes;
      DROP TABLE IF EXISTS email_mfa;
      DELETE FROM sessions;
      COMMIT;
    `);
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('shipping_methods') WHERE name = 'zone'").get()) {
    db.exec("ALTER TABLE shipping_methods ADD COLUMN zone TEXT NOT NULL DEFAULT 'fr'");
  }
  // Plus de brouillons : le site de test en tient lieu jusqu'à la publication.
  if (db.prepare("SELECT 1 FROM pragma_table_info('products') WHERE name = 'status'").get()) {
    db.exec('ALTER TABLE products DROP COLUMN status');
  }
  // Tarifs de départ, modifiables dans l'administration.
  const addMethod = db.prepare('INSERT INTO shipping_methods (name, description, price_cents, relay, zone) VALUES (?, ?, ?, ?, ?)');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (!db.prepare('SELECT 1 FROM shipping_methods').get() && tarifs) {
    const add = db.prepare('INSERT INTO shipping_methods (name, description, price_cents, free_from_cents, relay, zone) VALUES (?, ?, ?, ?, ?, ?)');
    for (const m of tarifs) add.run(m.nom, m.description, m.prix, m.franco ?? null, m.relais ? 1 : 0, m.zone);
  } else if (!db.prepare('SELECT 1 FROM shipping_methods').get()) {
    addMethod.run('Mondial Relay', 'En point relais, 3 à 5 jours ouvrés', 450, 1, 'fr');
    addMethod.run('Mondial Relay', 'En point relais, hors de France', 650, 1, 'eu');
    addMethod.run('Colissimo', 'À domicile, avec suivi', 690, 0, 'fr');
    addMethod.run('Delivengo', 'À domicile, hors de France, avec suivi', 990, 0, 'eu');
  } else if (version < 2) {
    // Colissimo en France, Delivengo à l'étranger, Mondial Relay dans les deux ; Chronopost retiré (une seule fois).
    db.exec(`
      BEGIN;
      DELETE FROM shipping_methods WHERE name = 'Chronopost';
      UPDATE shipping_methods SET zone = 'eu', description = 'À domicile, hors de France, avec suivi' WHERE name = 'Delivengo';
    `);
    const has = (name, zone) => db.prepare('SELECT 1 FROM shipping_methods WHERE name = ? AND zone = ?').get(name, zone);
    if (!has('Colissimo', 'fr')) addMethod.run('Colissimo', 'À domicile, avec suivi', 690, 0, 'fr');
    if (!has('Delivengo', 'eu')) addMethod.run('Delivengo', 'À domicile, hors de France, avec suivi', 990, 0, 'eu');
    if (!has('Mondial Relay', 'eu')) addMethod.run('Mondial Relay', 'En point relais, hors de France', 650, 1, 'eu');
    db.exec('COMMIT');
  }
  db.exec('PRAGMA user_version = 2');
  return db;
}

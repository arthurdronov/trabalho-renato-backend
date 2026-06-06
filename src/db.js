const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'chainwallet.db');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    setupTables();
  }
  return db;
}

function setupTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT    NOT NULL,
      email       TEXT    NOT NULL UNIQUE,
      address     TEXT    NOT NULL UNIQUE,
      balance     REAL    NOT NULL DEFAULT 5000,
      created_at  INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cred_id         TEXT    NOT NULL UNIQUE,
      public_key      TEXT    NOT NULL,
      counter         INTEGER NOT NULL DEFAULT 0,
      created_at      INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      email       TEXT    NOT NULL,
      challenge   TEXT    NOT NULL,
      type        TEXT    NOT NULL CHECK(type IN ('registration','authentication')),
      expires_at  INTEGER NOT NULL,
      used        INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      hash          TEXT    NOT NULL UNIQUE,
      from_user_id  INTEGER NOT NULL REFERENCES users(id),
      to_user_id    INTEGER NOT NULL REFERENCES users(id),
      amount        REAL    NOT NULL,
      note          TEXT    NOT NULL DEFAULT '',
      block_number  INTEGER NOT NULL,
      gas_used      TEXT    NOT NULL,
      confirmations INTEGER NOT NULL DEFAULT 12,
      created_at    INTEGER NOT NULL DEFAULT (unixepoch())
    );

    CREATE INDEX IF NOT EXISTS idx_tx_from ON transactions(from_user_id);
    CREATE INDEX IF NOT EXISTS idx_tx_to   ON transactions(to_user_id);
  `);

  // Cria o Demo Friend se não existir
  const demo = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@chainwallet.io');
  if (!demo) {
    db.prepare(`
      INSERT INTO users (name, email, address, balance)
      VALUES ('Demo Friend', 'demo@chainwallet.io', ?, 2000)
    `).run(genAddress());
  }
}

function genAddress() {
  const h = '0123456789abcdef';
  return '0x' + Array.from({ length: 40 }, () => h[Math.floor(Math.random() * 16)]).join('');
}

module.exports = { getDb };

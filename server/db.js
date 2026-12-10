import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'bottles.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY,
    email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pw_hash     TEXT NOT NULL,
    city        TEXT NOT NULL,
    country     TEXT NOT NULL,
    tz          TEXT NOT NULL DEFAULT 'UTC',
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  INTEGER NOT NULL
  );

  -- status: sea | held | kept | hidden
  CREATE TABLE IF NOT EXISTS bottles (
    id              INTEGER PRIMARY KEY,
    author_user_id  INTEGER REFERENCES users(id),
    author_guest    TEXT,
    body            TEXT NOT NULL,
    style           INTEGER NOT NULL,
    created_at      INTEGER NOT NULL,
    local_day       TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'sea',
    holder_user_id  INTEGER,
    holder_guest    TEXT,
    held_until      INTEGER,
    kept_by         INTEGER REFERENCES users(id),
    kept_at         INTEGER
  );
  CREATE INDEX IF NOT EXISTS bottles_status ON bottles(status);
  CREATE INDEX IF NOT EXISTS bottles_author ON bottles(author_user_id);
  CREATE INDEX IF NOT EXISTS bottles_kept ON bottles(kept_by);

  CREATE TABLE IF NOT EXISTS openings (
    id         INTEGER PRIMARY KEY,
    bottle_id  INTEGER NOT NULL REFERENCES bottles(id),
    user_id    INTEGER,
    guest      TEXT NOT NULL,
    city       TEXT,
    country    TEXT,
    opened_at  INTEGER NOT NULL,
    local_day  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS openings_bottle ON openings(bottle_id);
  CREATE INDEX IF NOT EXISTS openings_user_day ON openings(user_id, local_day);
  CREATE INDEX IF NOT EXISTS openings_guest_day ON openings(guest, local_day);

  CREATE TABLE IF NOT EXISTS replies (
    id          INTEGER PRIMARY KEY,
    bottle_id   INTEGER NOT NULL REFERENCES bottles(id),
    user_id     INTEGER,
    guest       TEXT NOT NULL,
    city        TEXT,
    country     TEXT,
    body        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    hidden      INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS replies_bottle ON replies(bottle_id);

  CREATE TABLE IF NOT EXISTS reports (
    id           INTEGER PRIMARY KEY,
    target_type  TEXT NOT NULL,
    target_id    INTEGER NOT NULL,
    reporter     TEXT NOT NULL,
    reason       TEXT,
    created_at   INTEGER NOT NULL,
    UNIQUE (target_type, target_id, reporter)
  );

  CREATE TABLE IF NOT EXISTS rate_events (
    ip    TEXT NOT NULL,
    kind  TEXT NOT NULL,
    at    INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS rate_events_lookup ON rate_events(ip, kind, at);
`);

export function q(sql) {
  return db.prepare(sql);
}

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

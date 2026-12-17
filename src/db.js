import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  phone      TEXT PRIMARY KEY,
  name       TEXT,
  unit       TEXT,
  role       TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('staff','tech','admin')),
  on_duty    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  code           TEXT NOT NULL UNIQUE,
  reporter_phone TEXT NOT NULL,
  reporter_name  TEXT,
  unit           TEXT NOT NULL,
  category       TEXT NOT NULL,
  priority       TEXT NOT NULL DEFAULT 'Biasa',
  description    TEXT NOT NULL,
  attachment     TEXT,
  device         TEXT,
  status         TEXT NOT NULL DEFAULT 'BARU'
                 CHECK (status IN ('BARU','DIPROSES','DITUNDA','SELESAI','BATAL')),
  assignee_phone TEXT,
  rating         INTEGER,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  closed_at      TEXT,
  reminded_at    TEXT,
  escalated_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_status   ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_reporter ON tickets(reporter_phone);
CREATE INDEX IF NOT EXISTS idx_tickets_created  ON tickets(created_at);

CREATE TABLE IF NOT EXISTS ticket_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id   INTEGER NOT NULL REFERENCES tickets(id),
  from_status TEXT,
  to_status   TEXT NOT NULL,
  actor_phone TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_ticket ON ticket_events(ticket_id);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  phone      TEXT PRIMARY KEY,
  step       TEXT NOT NULL,
  data       TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // Migrasi untuk database lama yang dibuat sebelum kolom device ada.
  const cols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
  if (!cols.includes('device')) db.exec('ALTER TABLE tickets ADD COLUMN device TEXT');
  return db;
}

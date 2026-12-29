import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

export const SCHEMA_VERSION_V1 = 1;

export function openDatabase(dbPath: string): Db {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  return db;
}

export function hasTable(db: Db, name: string): boolean {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { ok?: number } | undefined;
  return Boolean(row && row.ok);
}

export function schemaVersion(db: Db): number {
  if (!hasTable(db, 'meta')) return 0;
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value?: string } | undefined;
  const version = Number(row?.value ?? 0);
  return Number.isFinite(version) ? version : 0;
}

export function createSchemaV1(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notebooks (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY, notebook_id INTEGER NOT NULL REFERENCES notebooks(id),
      title TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS note_tags (
      note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (note_id, tag_id)
    );
    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL, mime TEXT NOT NULL, byte_size INTEGER NOT NULL, content BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_notes_notebook ON notes(notebook_id);
    CREATE INDEX IF NOT EXISTS ix_notes_updated ON notes(updated_at DESC, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_tags_v1_name ON tags(name);
    CREATE INDEX IF NOT EXISTS ix_note_tags_tag ON note_tags(tag_id);
    CREATE INDEX IF NOT EXISTS ix_attachments_note ON attachments(note_id);
    INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '1');
    INSERT OR IGNORE INTO meta(key, value) VALUES ('app_name', 'yantai');
  `);
}

export function ensureSchema(db: Db): number {
  const version = schemaVersion(db);
  if (version === 0) createSchemaV1(db);
  return schemaVersion(db);
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw error;
  }
}
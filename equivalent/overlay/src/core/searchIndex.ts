import type { Db } from './db';
import { normalizeSearchText, queryTerms, tokenizeFields, indexTokens } from './search';
import type { SearchField } from './types';

export interface IndexedHit { id: number; score: number; matchedFields: SearchField[]; updatedAt: string; }

const FIELD_ORDER: SearchField[] = ['title', 'body', 'tags'];

function fieldTokens(value: string): string { return indexTokens(value).map((t) => t.term).join(' '); }

export function createSearchSchema(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS search_source (
      note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
      title TEXT NOT NULL, body TEXT NOT NULL, tags TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
      title, body, tags, content='search_source', content_rowid='note_id', tokenize='unicode61 remove_diacritics 0'
    );
    CREATE TRIGGER IF NOT EXISTS search_source_ai AFTER INSERT ON search_source BEGIN
      INSERT INTO search_fts(rowid, title, body, tags) VALUES (new.note_id, new.title, new.body, new.tags);
    END;
    CREATE TRIGGER IF NOT EXISTS search_source_ad AFTER DELETE ON search_source BEGIN
      INSERT INTO search_fts(search_fts, rowid, title, body, tags) VALUES ('delete', old.note_id, old.title, old.body, old.tags);
    END;
    CREATE TRIGGER IF NOT EXISTS search_source_au AFTER UPDATE ON search_source BEGIN
      INSERT INTO search_fts(search_fts, rowid, title, body, tags) VALUES ('delete', old.note_id, old.title, old.body, old.tags);
      INSERT INTO search_fts(rowid, title, body, tags) VALUES (new.note_id, new.title, new.body, new.tags);
    END;
  `);
}

function tokensForNote(db: Db, noteId: number): { title: string; body: string; tags: string } | null {
  const note = db.prepare('SELECT title, body FROM notes WHERE id = ?').get(noteId) as { title: string; body: string } | undefined;
  if (!note) return null;
  const tagRows = db.prepare('SELECT t.path FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.path').all(noteId) as Array<{ path: string }>;
  const fields = tokenizeFields({ title: note.title, body: note.body, tags: tagRows.map((r) => r.path) });
  return { title: fieldTokens(note.title), body: fieldTokens(note.body), tags: tagRows.map((r) => fieldTokens(r.path)).join(' ') };
}

export function removeNoteIndex(db: Db, noteId: number): void {
  db.prepare('DELETE FROM search_source WHERE note_id = ?').run(noteId);
}

export function indexNote(db: Db, noteId: number): void {
  const tokens = tokensForNote(db, noteId);
  db.prepare('DELETE FROM search_source WHERE note_id = ?').run(noteId);
  if (!tokens) return;
  db.prepare('INSERT INTO search_source(note_id, title, body, tags) VALUES (?, ?, ?, ?)').run(noteId, tokens.title, tokens.body, tokens.tags);
}

export function rebuildSearchIndex(db: Db): { indexed: number } {
  // Performance (10k-note corpus): populate search_source without the per-row FTS
  // triggers, then rebuild the FTS index in one pass.
  db.exec('DELETE FROM search_source;');
  db.exec('DROP TRIGGER IF EXISTS search_source_ai;');
  db.exec('DROP TRIGGER IF EXISTS search_source_ad;');
  db.exec('DROP TRIGGER IF EXISTS search_source_au;');
  const ids = (db.prepare('SELECT id FROM notes ORDER BY id').all() as Array<{ id: number }>).map((r) => Number(r.id));
  const insert = db.prepare('INSERT INTO search_source(note_id, title, body, tags) VALUES (?, ?, ?, ?)');
  const noteStmt = db.prepare('SELECT title, body FROM notes WHERE id = ?');
  const tagStmt = db.prepare('SELECT t.path FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.path');
  for (const id of ids) {
    const note = noteStmt.get(id) as { title: string; body: string } | undefined; if (!note) continue;
    const tagRows = tagStmt.all(id) as Array<{ path: string }>;
    insert.run(id, fieldTokens(note.title), fieldTokens(note.body), tagRows.map((r) => fieldTokens(r.path)).join(' '));
  }
  db.exec("INSERT INTO search_fts(search_fts) VALUES ('rebuild');");
  db.exec(`CREATE TRIGGER IF NOT EXISTS search_source_ai AFTER INSERT ON search_source BEGIN
    INSERT INTO search_fts(rowid, title, body, tags) VALUES (new.note_id, new.title, new.body, new.tags);
  END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS search_source_ad AFTER DELETE ON search_source BEGIN
    INSERT INTO search_fts(search_fts, rowid, title, body, tags) VALUES ('delete', old.note_id, old.title, old.body, old.tags);
  END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS search_source_au AFTER UPDATE ON search_source BEGIN
    INSERT INTO search_fts(search_fts, rowid, title, body, tags) VALUES ('delete', old.note_id, old.title, old.body, old.tags);
    INSERT INTO search_fts(rowid, title, body, tags) VALUES (new.note_id, new.title, new.body, new.tags);
  END;`);
  return { indexed: ids.length };
}

export function searchIndexTerms(db: Db, query: string): IndexedHit[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const match = terms.map((term) => `"${term.replace(/"/g, '""')}"`).join(' AND ');
  const rows = db.prepare('SELECT rowid AS note_id, bm25(search_fts, 6.0, 1.0, 2.5) AS rank FROM search_fts WHERE search_fts MATCH ?').all(match) as Array<{ note_id: number; rank: number }>;
  if (rows.length === 0) return [];
  // Review F-03: depends only on the deduplicated query-term set (TASK §二变更一3).
  const normalizedQuery = terms.join(' ');
  const hits: IndexedHit[] = [];
  const metaStmt = db.prepare('SELECT n.updated_at, n.title, n.body, s.title AS t_title, s.body AS t_body, s.tags AS t_tags FROM notes n JOIN search_source s ON s.note_id = n.id WHERE n.id = ?');
  for (const row of rows) {
    const id = Number(row.note_id);
    const meta = metaStmt.get(id) as { updated_at: string; title: string; body: string; t_title: string; t_body: string; t_tags: string } | undefined;
    if (!meta) continue;
    let score = -Number(row.rank);
    if (normalizedQuery) {
      if (String(meta.title).normalize('NFKC').toLowerCase().includes(normalizedQuery)) score += 3;
      if (String(meta.body).normalize('NFKC').toLowerCase().includes(normalizedQuery)) score += 1;
    }
    const tTitle = new Set(meta.t_title.split(' ').filter(Boolean)); const tBody = new Set(meta.t_body.split(' ').filter(Boolean)); const tTags = new Set(meta.t_tags.split(' ').filter(Boolean));
    const matched = new Set<SearchField>();
    for (const term of terms) { if (tTitle.has(term)) matched.add('title'); if (tBody.has(term)) matched.add('body'); if (tTags.has(term)) matched.add('tags'); }
    hits.push({ id, score: Math.round(score * 1e6) / 1e6, matchedFields: FIELD_ORDER.filter((f) => matched.has(f)), updatedAt: String(meta.updated_at) });
  }
  hits.sort((a, b) => b.score - a.score || (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0) || a.id - b.id);
  return hits;
}

import type { Db } from './db';
import { normalizeSearchText, queryTerms, tokenizeFields } from './search';
import type { SearchField } from './types';

export interface IndexedHit { id: number; score: number; matchedFields: SearchField[]; updatedAt: string; }

const FIELD_WEIGHT: Record<SearchField, number> = { title: 6, body: 1, tags: 2.5 };
const FIELD_ORDER: SearchField[] = ['title', 'body', 'tags'];

export function createSearchSchema(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS search_docs (
      note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
      title_len INTEGER NOT NULL, body_len INTEGER NOT NULL, tags_len INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS search_postings (
      note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      field TEXT NOT NULL CHECK(field IN ('title','body','tags')),
      term TEXT NOT NULL, tf INTEGER NOT NULL, positions TEXT NOT NULL,
      PRIMARY KEY (note_id, field, term)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS search_terms (term TEXT PRIMARY KEY, df INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_search_postings_term ON search_postings(term, note_id);
  `);
}

function fieldLengths(db: Db, noteId: number): Record<SearchField, number> {
  const row = db.prepare('SELECT title_len, body_len, tags_len FROM search_docs WHERE note_id = ?').get(noteId) as { title_len?: number; body_len?: number; tags_len?: number } | undefined;
  return { title: Number(row?.title_len ?? 0), body: Number(row?.body_len ?? 0), tags: Number(row?.tags_len ?? 0) };
}

interface PostingRow { noteId: number; field: SearchField; term: string; tf: number; positions: string; }

function insertPostingRows(db: Db, rows: PostingRow[]): void {
  for (let start = 0; start < rows.length; start += 200) {
    const chunk = rows.slice(start, start + 200);
    const marks = chunk.map(() => '(?, ?, ?, ?, ?)').join(', ');
    const params: unknown[] = [];
    for (const row of chunk) params.push(row.noteId, row.field, row.term, row.tf, row.positions);
    db.prepare(`INSERT OR IGNORE INTO search_postings(note_id, field, term, tf, positions) VALUES ${marks}`).run(...params);
  }
}

function refreshTermStats(db: Db, terms: Iterable<string>): void {
  const countStmt = db.prepare('SELECT COUNT(DISTINCT note_id) AS c FROM search_postings WHERE term = ?');
  const upsert = db.prepare('INSERT INTO search_terms(term, df) VALUES (?, ?) ON CONFLICT(term) DO UPDATE SET df = excluded.df');
  const remove = db.prepare('DELETE FROM search_terms WHERE term = ?');
  for (const term of terms) {
    const df = Number((countStmt.get(term) as { c: number }).c);
    if (df > 0) upsert.run(term, df); else remove.run(term);
  }
}

export function removeNoteIndex(db: Db, noteId: number): void {
  const oldTerms = (db.prepare('SELECT DISTINCT term FROM search_postings WHERE note_id = ?').all(noteId) as Array<{ term: string }>).map((r) => r.term);
  db.prepare('DELETE FROM search_postings WHERE note_id = ?').run(noteId);
  db.prepare('DELETE FROM search_docs WHERE note_id = ?').run(noteId);
  if (oldTerms.length) refreshTermStats(db, oldTerms);
}

function buildFieldTokens(db: Db, noteId: number) {
  const note = db.prepare('SELECT title, body FROM notes WHERE id = ?').get(noteId) as { title: string; body: string } | undefined;
  if (!note) return null;
  const tagRows = db.prepare('SELECT t.path FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.path').all(noteId) as Array<{ path: string }>;
  return tokenizeFields({ title: note.title, body: note.body, tags: tagRows.map((r) => r.path) });
}

export function indexNote(db: Db, noteId: number): void {
  const oldTerms = (db.prepare('SELECT DISTINCT term FROM search_postings WHERE note_id = ?').all(noteId) as Array<{ term: string }>).map((r) => r.term);
  db.prepare('DELETE FROM search_postings WHERE note_id = ?').run(noteId);
  db.prepare('DELETE FROM search_docs WHERE note_id = ?').run(noteId);
  const fields = buildFieldTokens(db, noteId);
  if (!fields) { if (oldTerms.length) refreshTermStats(db, oldTerms); return; }
  const postingRows: PostingRow[] = [];
  const nextTerms = new Set<string>();
  for (const field of fields) {
    const grouped = new Map<string, number[]>();
    for (const token of field.tokens) { const list = grouped.get(token.term) ?? []; list.push(token.pos); grouped.set(token.term, list); }
    for (const [term, positions] of grouped) { postingRows.push({ noteId, field: field.field, term, tf: positions.length, positions: positions.join(',') }); nextTerms.add(term); }
  }
  insertPostingRows(db, postingRows);
  db.prepare('INSERT INTO search_docs(note_id, title_len, body_len, tags_len) VALUES (?, ?, ?, ?)').run(noteId, fields[0].length, fields[1].length, fields[2].length);
  const oldSet = new Set(oldTerms);
  const affected = new Set<string>();
  for (const term of nextTerms) if (!oldSet.has(term)) affected.add(term);
  for (const term of oldSet) if (!nextTerms.has(term)) affected.add(term);
  if (affected.size) refreshTermStats(db, affected);
}

export function rebuildSearchIndex(db: Db): { indexed: number } {
  db.exec('DELETE FROM search_postings; DELETE FROM search_docs; DELETE FROM search_terms;');
  // Performance (10k-note corpus): the term lookup index is only needed for query
  // and incremental updates. Dropping it during a full rebuild and recreating it
  // once at the end avoids per-row index maintenance on ~1.7M postings.
  db.exec('DROP INDEX IF EXISTS ix_search_postings_term');
  const ids = (db.prepare('SELECT id FROM notes ORDER BY id').all() as Array<{ id: number }>).map((r) => Number(r.id));
  const insertDoc = db.prepare('INSERT INTO search_docs(note_id, title_len, body_len, tags_len) VALUES (?, ?, ?, ?)');
  const insertPosting = db.prepare('INSERT OR IGNORE INTO search_postings(note_id, field, term, tf, positions) VALUES (?, ?, ?, ?, ?)');
  const noteStmt = db.prepare('SELECT title, body FROM notes WHERE id = ?');
  const tagStmt = db.prepare('SELECT t.path FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.path');
  const termToNotes = new Map<string, Set<number>>();
  for (const id of ids) {
    const note = noteStmt.get(id) as { title: string; body: string } | undefined; if (!note) continue;
    const tagRows = tagStmt.all(id) as Array<{ path: string }>;
    const fields = tokenizeFields({ title: note.title, body: note.body, tags: tagRows.map((r) => r.path) });
    for (const field of fields) {
      const grouped = new Map<string, number[]>();
      for (const token of field.tokens) { const list = grouped.get(token.term) ?? []; list.push(token.pos); grouped.set(token.term, list); }
      for (const [term, positions] of grouped) {
        insertPosting.run(id, field.field, term, positions.length, positions.join(','));
        let set = termToNotes.get(term); if (!set) { set = new Set<number>(); termToNotes.set(term, set); }
        set.add(id);
      }
    }
    insertDoc.run(id, fields[0].length, fields[1].length, fields[2].length);
  }
  const insertTerm = db.prepare('INSERT INTO search_terms(term, df) VALUES (?, ?)');
  for (const [term, notes] of termToNotes) insertTerm.run(term, notes.size);
  db.exec('CREATE INDEX IF NOT EXISTS ix_search_postings_term ON search_postings(term, note_id)');
  return { indexed: ids.length };
}

export function searchIndexTerms(db: Db, query: string): IndexedHit[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const totalDocs = Number((db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number }).c);
  if (totalDocs === 0) return [];

  const perTerm = new Map<string, Map<number, Partial<Record<SearchField, number>>>>();
  let candidates: Set<number> | null = null;
  for (const term of terms) {
    const rows = db.prepare('SELECT note_id, field, tf FROM search_postings WHERE term = ?').all(term) as Array<{ note_id: number; field: SearchField; tf: number }>;
    const byNote = new Map<number, Partial<Record<SearchField, number>>>();
    const present = new Set<number>();
    for (const row of rows) {
      const id = Number(row.note_id);
      let entry = byNote.get(id); if (!entry) { entry = {}; byNote.set(id, entry); }
      entry[row.field] = Number(row.tf);
      present.add(id);
    }
    if (present.size === 0) return [];
    perTerm.set(term, byNote);
    if (!candidates) candidates = present;
    else { const next = new Set<number>(); for (const id of [...candidates]) if (present.has(id)) next.add(id); candidates = next; }
    if (candidates.size === 0) return [];
  }
  if (!candidates || candidates.size === 0) return [];

  const termDf = new Map<string, number>();
  const dfStmt = db.prepare('SELECT df FROM search_terms WHERE term = ?');
  for (const term of terms) termDf.set(term, Number((dfStmt.get(term) as { df?: number } | undefined)?.df ?? 0));
  // Review F-03: the phrase bonus must depend only on the deduplicated query-term set,
  // never on the raw query string (TASK §二变更一3). '知识库 知识库' vs '知识 知识库' vs '知识库'
  // share the same deduplicated terms and therefore identical scores (the phrase bonus keys
  // off the canonical deduplicated term sequence, not the raw user string).
  const normalizedQuery = terms.join(' ');
  const metaStmt = db.prepare('SELECT n.updated_at, n.title, n.body FROM notes n JOIN search_docs d ON d.note_id = n.id WHERE n.id = ?');

  const hits: IndexedHit[] = [];
  for (const id of candidates) {
    const meta = metaStmt.get(id) as { updated_at: string; title: string; body: string } | undefined;
    if (!meta) continue;
    const lengths = fieldLengths(db, id);
    let score = 0;
    const matchedFields = new Set<SearchField>();
    for (const term of terms) {
      const entry = perTerm.get(term)?.get(id); if (!entry) continue;
      const df = termDf.get(term) ?? 0;
      const idf = 1 + Math.log((totalDocs + 1) / (df + 1));
      let termScore = 0;
      for (const field of FIELD_ORDER) {
        const tf = Number(entry[field] ?? 0);
        if (tf > 0) { matchedFields.add(field); termScore += FIELD_WEIGHT[field] * tf / (1 + 0.012 * lengths[field]); }
      }
      score += idf * termScore;
    }
    if (normalizedQuery) {
      const title = normalizeSearchText(meta.title); const body = normalizeSearchText(meta.body);
      if (title.includes(normalizedQuery)) score += 3;
      if (body.includes(normalizedQuery)) score += 1;
    }
    hits.push({ id: Number(id), score: Math.round(score * 1e6) / 1e6, matchedFields: FIELD_ORDER.filter((f) => matchedFields.has(f)), updatedAt: String(meta.updated_at) });
  }
  hits.sort((a, b) => b.score - a.score || (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0) || a.id - b.id);
  return hits;
}
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname } from 'node:path';
import { ensureSchema, schemaVersion, transaction, type Db } from './db';
import { indexNote, rebuildSearchIndex, removeNoteIndex, searchIndexTerms } from './searchIndex';
import { applyRenamePlan, cleanTagName, loadTagRows, planBulkRename, subtreeIds, type RenamePlan, type TagRow } from './tags';
import { AppError, DEFAULT_SETTINGS, type AttachmentDetail, type AttachmentMeta, type BulkRenamePreview, type BulkRenameSpec, type CreateNoteInput, type ListNotesParams, type NoteDetail, type NoteSummary, type Notebook, type SearchField, type SearchItem, type SearchResult, type Settings, type Tag, type UpdateNoteInput, type ZipExportResult } from './types';
import { exportNotesZip } from './zipExport';

const MAX_BODY = 2_000_000;
const MAX_ATTACHMENT = 8 * 1024 * 1024;

export function mimeForName(name: string): string {
  const ext = extname(name).toLowerCase();
  const map: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.csv': 'text/csv', '.zip': 'application/zip' };
  return map[ext] ?? 'application/octet-stream';
}

function likeEscape(value: string): string { return `%${value.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`; }
function snippetOf(body: string, length = 150): string { const flat = body.replace(/!?\[([^\]]*)\]\(attachment:\/\/\d+\)/g, '$1').replace(/\s+/g, ' ').trim(); return flat.length > length ? `${flat.slice(0, length)}…` : flat; }

export class NotesService {
  readonly db: Db;
  constructor(db: Db) { this.db = db; ensureSchema(db); }

  private isV2(): boolean { return schemaVersion(this.db) >= 2; }
  private ensureV2(): void { if (!this.isV2()) throw new AppError('SCHEMA_V1', 'database is still schema v1; run migrate first'); }

  listNotebooks(): Notebook[] {
    const rows = this.db.prepare(`SELECT n.id, n.name, (SELECT COUNT(*) FROM notes x WHERE x.notebook_id = n.id) AS noteCount FROM notebooks n ORDER BY n.id`).all() as Array<{ id: number; name: string; noteCount: number }>;
    return rows.map((r) => ({ id: Number(r.id), name: r.name, noteCount: Number(r.noteCount) }));
  }

  private tagFromRow(r: Record<string, unknown>): Tag {
    return { id: Number(r.id), name: String(r.name), parentId: r.parent_id === null || r.parent_id === undefined ? null : Number(r.parent_id), path: String(r.path ?? r.name), depth: Number(r.depth ?? 0), noteCount: Number(r.noteCount ?? 0) };
  }

  listTags(): Tag[] {
    if (!this.isV2()) {
      const rows = this.db.prepare(`SELECT t.id, t.name, (SELECT COUNT(DISTINCT nt.note_id) FROM note_tags nt WHERE nt.tag_id = t.id) AS noteCount FROM tags t ORDER BY t.name COLLATE NOCASE, t.id`).all() as Array<Record<string, unknown>>;
      return rows.map((r) => ({ id: Number(r.id), name: String(r.name), parentId: null, path: String(r.name), depth: 0, noteCount: Number(r.noteCount) }));
    }
    const rows = this.db.prepare(`SELECT t.id, t.name, t.parent_id, t.path, t.depth, (SELECT COUNT(DISTINCT nt.note_id) FROM note_tags nt WHERE nt.tag_id = t.id) AS noteCount FROM tags t ORDER BY t.path COLLATE NOCASE, t.id`).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.tagFromRow(r));
  }

  private tagsForNote(noteId: number): Tag[] {
    if (!this.isV2()) {
      const rows = this.db.prepare(`SELECT t.id, t.name, (SELECT COUNT(DISTINCT nt2.note_id) FROM note_tags nt2 WHERE nt2.tag_id = t.id) AS noteCount FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.name COLLATE NOCASE, t.id`).all(noteId) as Array<Record<string, unknown>>;
      return rows.map((r) => ({ id: Number(r.id), name: String(r.name), parentId: null, path: String(r.name), depth: 0, noteCount: Number(r.noteCount) }));
    }
    const rows = this.db.prepare(`SELECT t.id, t.name, t.parent_id, t.path, t.depth, (SELECT COUNT(DISTINCT nt2.note_id) FROM note_tags nt2 WHERE nt2.tag_id = t.id) AS noteCount FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.path COLLATE NOCASE, t.id`).all(noteId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.tagFromRow(r));
  }

  private summary(row: Record<string, unknown>, body: string, score = 0, matchedFields: SearchField[] = []): SearchItem {
    const id = Number(row.id);
    return { id, notebookId: Number(row.notebook_id), notebookName: String(row.notebook_name ?? ''), title: String(row.title), snippet: snippetOf(body), updatedAt: String(row.updated_at), tags: this.tagsForNote(id), score, matchedFields };
  }

  private legacyList(params: ListNotesParams): SearchResult {
    const limit = Math.max(1, Math.min(Number(params.limit ?? 30), 200));
    const offset = Math.max(0, Number(params.offset ?? 0));
    const where: string[] = []; const args: unknown[] = [];
    if (params.notebookId) { where.push('n.notebook_id = ?'); args.push(params.notebookId); }
    const tagId = Number(params.tagId ?? 0);
    if (tagId) {
      if (this.isV2()) { where.push(`EXISTS (SELECT 1 FROM note_tags f WHERE f.note_id = n.id AND f.tag_id IN (${this.descendantTagIds(tagId).map(() => '?').join(',')}))`); args.push(...this.descendantTagIds(tagId)); }
      else { where.push('EXISTS (SELECT 1 FROM note_tags f WHERE f.note_id = n.id AND f.tag_id = ?)'); args.push(tagId); }
    }
    const query = String(params.query ?? '').trim();
    if (query) { where.push("(n.title LIKE ? ESCAPE '\\' OR n.body LIKE ? ESCAPE '\\')"); args.push(likeEscape(query), likeEscape(query)); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS c FROM notes n ${clause}`).get(...args) as { c: number }).c);
    const rows = this.db.prepare(`SELECT n.id, n.notebook_id, n.title, n.body, n.updated_at, nb.name AS notebook_name FROM notes n JOIN notebooks nb ON nb.id = n.notebook_id ${clause} ORDER BY n.updated_at DESC, n.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as Array<Record<string, unknown>>;
    const items = rows.map((r) => this.summary(r, String(r.body)));
    return { items, total, limit, offset, hasMore: offset + items.length < total };
  }

  listNotes(params: ListNotesParams = {}): SearchResult {
    const query = String(params.query ?? '').trim();
    if (this.isV2() && query) return this.search(params);
    return this.legacyList(params);
  }

  private descendantTagIds(tagId: number): number[] {
    const rows = this.db.prepare(`WITH RECURSIVE tree(id) AS (SELECT id FROM tags WHERE id = ? UNION ALL SELECT t.id FROM tags t JOIN tree ON t.parent_id = tree.id) SELECT id FROM tree`).all(tagId) as Array<{ id: number }>;
    return rows.map((r) => Number(r.id));
  }

  private filterIdsForTags(tagIds: number[]) {
    if (tagIds.length === 0) return new Set<number>();
    const marks = tagIds.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT DISTINCT note_id FROM note_tags WHERE tag_id IN (${marks})`).all(...tagIds) as Array<{ note_id: number }>;
    return new Set(rows.map((r) => Number(r.note_id)));
  }

  search(params: ListNotesParams = {}): SearchResult {
    this.ensureV2();
    const limit = Math.max(1, Math.min(Number(params.limit ?? 20), 200));
    const offset = Math.max(0, Number(params.offset ?? 0));
    const query = String(params.query ?? '').trim();
    if (!query) return this.legacyList({ ...params, limit, offset, query: '' });
    const hits = searchIndexTerms(this.db, query);
    if (hits.length === 0) return { items: [], total: 0, limit, offset, hasMore: false };
    const notebookFilter = params.notebookId ? Number(params.notebookId) : null;
    const tagFilter = params.tagId ? this.filterIdsForTags(this.descendantTagIds(Number(params.tagId))) : null;
    const noteScope = new Map<number, { notebook_id: number }>();
    if (notebookFilter !== null || tagFilter !== null) {
      const rows = this.db.prepare('SELECT id, notebook_id FROM notes').all() as Array<{ id: number; notebook_id: number }>;
      for (const row of rows) noteScope.set(Number(row.id), { notebook_id: Number(row.notebook_id) });
    }
    const filtered = hits.filter((hit) => {
      if (notebookFilter !== null && noteScope.get(hit.id)?.notebook_id !== notebookFilter) return false;
      if (tagFilter !== null && !tagFilter.has(hit.id)) return false;
      return true;
    });
    const page = filtered.slice(offset, offset + limit);
    if (page.length === 0) return { items: [], total: filtered.length, limit, offset, hasMore: offset < filtered.length };
    const marks = page.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT n.id, n.notebook_id, n.title, n.body, n.updated_at, nb.name AS notebook_name FROM notes n JOIN notebooks nb ON nb.id = n.notebook_id WHERE n.id IN (${marks})`).all(...page.map((p) => p.id)) as Array<Record<string, unknown>>;
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const items: SearchItem[] = [];
    for (const hit of page) { const row = byId.get(hit.id); if (row) items.push(this.summary(row, String(row.body), hit.score, hit.matchedFields)); }
    return { items, total: filtered.length, limit, offset, hasMore: offset + items.length < filtered.length };
  }

  getNote(id: number): NoteDetail | null {
    const row = this.db.prepare('SELECT n.id, n.notebook_id, n.title, n.body, n.created_at, n.updated_at, nb.name AS notebook_name FROM notes n JOIN notebooks nb ON nb.id = n.notebook_id WHERE n.id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const summary = this.summary(row, String(row.body));
    const attachments = this.db.prepare('SELECT id, note_id, original_name, mime, byte_size, content FROM attachments WHERE note_id = ? ORDER BY id').all(id) as Array<Record<string, unknown>>;
    return { ...summary, body: String(row.body), createdAt: String(row.created_at), attachments: attachments.map((a) => ({ id: Number(a.id), noteId: Number(a.note_id), name: String(a.original_name), mime: String(a.mime), byteSize: Number(a.byte_size), dataBase64: Number(a.byte_size) <= 262144 ? Buffer.from(a.content as Uint8Array).toString('base64') : null })) };
  }

  private requireNotebook(id: number): void { if (!this.db.prepare('SELECT 1 AS ok FROM notebooks WHERE id = ?').get(id)) throw new AppError('NOTEBOOK_NOT_FOUND', `notebook ${id} does not exist`); }

  private replaceTags(noteId: number, tags: number[]): void {
    const unique = [...new Set(tags.map(Number))];
    for (const tagId of unique) if (!this.db.prepare('SELECT 1 AS ok FROM tags WHERE id = ?').get(tagId)) throw new AppError('TAG_NOT_FOUND', `tag ${tagId} does not exist`);
    this.db.prepare('DELETE FROM note_tags WHERE note_id = ?').run(noteId);
    const insert = this.db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES (?, ?)');
    for (const tagId of unique) insert.run(noteId, tagId);
  }

  createNote(input: CreateNoteInput): NoteDetail {
    const notebookId = Number(input.notebookId); this.requireNotebook(notebookId);
    const title = String(input.title ?? '未命名笔记').trim() || '未命名笔记'; const body = String(input.body ?? '');
    if (title.length > 240) throw new AppError('TITLE_TOO_LONG', 'title must be at most 240 characters');
    if (body.length > MAX_BODY) throw new AppError('BODY_TOO_LONG', 'body is too large');
    const now = new Date().toISOString();
    const id = transaction(this.db, () => {
      const info = this.db.prepare('INSERT INTO notes(notebook_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(notebookId, title, body, now, now);
      const noteId = Number(info.lastInsertRowid); this.replaceTags(noteId, input.tags ?? []);
      if (this.isV2()) indexNote(this.db, noteId);
      return noteId;
    });
    return this.getNote(id)!;
  }

  updateNote(id: number, input: UpdateNoteInput): NoteDetail {
    const existing = this.getNote(id); if (!existing) throw new AppError('NOTE_NOT_FOUND', `note ${id} does not exist`);
    const title = input.title === undefined ? existing.title : String(input.title).trim() || '未命名笔记';
    const body = input.body === undefined ? existing.body : String(input.body);
    if (title.length > 240) throw new AppError('TITLE_TOO_LONG', 'title must be at most 240 characters');
    if (body.length > MAX_BODY) throw new AppError('BODY_TOO_LONG', 'body is too large');
    transaction(this.db, () => {
      this.db.prepare('UPDATE notes SET title = ?, body = ?, updated_at = ? WHERE id = ?').run(title, body, new Date().toISOString(), id);
      if (input.tags !== undefined) this.replaceTags(id, input.tags);
      if (this.isV2()) indexNote(this.db, id);
    });
    return this.getNote(id)!;
  }

  deleteNote(id: number): { deleted: boolean; id: number } {
    const info = transaction(this.db, () => { if (this.isV2()) removeNoteIndex(this.db, id); return this.db.prepare('DELETE FROM notes WHERE id = ?').run(id); });
    return { deleted: Number(info.changes) > 0, id };
  }

  createTag(name: string, parentId?: number | null): Tag {
    const clean = cleanTagName(name); if (!clean.ok) throw new AppError('TAG_NAME_INVALID', clean.message);
    if (!this.isV2()) {
      if (parentId !== undefined && parentId !== null) throw new AppError('SCHEMA_V1', 'hierarchical tags require schema v2');
      try { const info = this.db.prepare('INSERT INTO tags(name) VALUES (?)').run(clean.value); return this.listTags().find((t) => t.id === Number(info.lastInsertRowid))!; }
      catch (error) { if (String(error).includes('UNIQUE')) throw new AppError('TAG_EXISTS', `tag '${clean.value}' already exists`); throw error; }
    }
    let parent: TagRow | undefined; let depth = 0; let path = clean.value;
    if (parentId !== undefined && parentId !== null) {
      parent = loadTagRows(this.db).find((r) => r.id === Number(parentId));
      if (!parent) throw new AppError('TAG_NOT_FOUND', `parent tag ${parentId} does not exist`);
      depth = parent.depth + 1; if (depth > 3) throw new AppError('TAG_DEPTH', 'tag depth cannot exceed 4 levels');
      path = `${parent.path}/${clean.value}`;
    }
    const duplicate = parent ? this.db.prepare('SELECT id FROM tags WHERE parent_id = ? AND name = ?').get(parent.id, clean.value) : this.db.prepare('SELECT id FROM tags WHERE parent_id IS NULL AND name = ?').get(clean.value);
    if (duplicate) throw new AppError('TAG_EXISTS', `same-level tag '${clean.value}' already exists`);
    try {
      const info = this.db.prepare('INSERT INTO tags(name, parent_id, path, depth) VALUES (?, ?, ?, ?)').run(clean.value, parent ? parent.id : null, path, depth);
      return this.listTags().find((t) => t.id === Number(info.lastInsertRowid))!;
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new AppError('TAG_EXISTS', `tag path '${path}' already exists`);
      throw error;
    }
  }

  setNoteTags(noteId: number, tagIds: number[]): NoteDetail {
    if (!this.db.prepare('SELECT 1 AS ok FROM notes WHERE id = ?').get(noteId)) throw new AppError('NOTE_NOT_FOUND', `note ${noteId} does not exist`);
    transaction(this.db, () => { this.replaceTags(noteId, tagIds); if (this.isV2()) indexNote(this.db, noteId); });
    return this.getNote(noteId)!;
  }

  private affectedNoteIdsForTags(tagIds: number[]): number[] {
    if (tagIds.length === 0) return [];
    const marks = tagIds.map(() => '?').join(',');
    return (this.db.prepare(`SELECT DISTINCT note_id FROM note_tags WHERE tag_id IN (${marks}) ORDER BY note_id`).all(...tagIds) as Array<{ note_id: number }>).map((r) => Number(r.note_id));
  }

  private previewForRows(rows: TagRow[], spec: BulkRenameSpec, applied: boolean): BulkRenamePreview {
    const plan: RenamePlan = planBulkRename(rows, spec);
    const noteIds = this.affectedNoteIdsForTags(plan.changedTagIds);
    return { applied, affectedNotes: noteIds.length, noteIds, changes: plan.changes, conflicts: plan.conflicts };
  }

  previewBulkRename(spec: BulkRenameSpec): BulkRenamePreview {
    this.ensureV2();
    return this.previewForRows(loadTagRows(this.db), spec, false);
  }

  bulkRename(spec: BulkRenameSpec): BulkRenamePreview {
    this.ensureV2();
    return transaction(this.db, () => {
      const rows = loadTagRows(this.db); const plan = planBulkRename(rows, spec);
      const noteIds = this.affectedNoteIdsForTags(plan.changedTagIds);
      const result: BulkRenamePreview = { applied: plan.conflicts.length === 0 && plan.changes.length > 0, affectedNotes: noteIds.length, noteIds, changes: plan.changes, conflicts: plan.conflicts };
      if (plan.conflicts.length > 0) { result.applied = false; return result; }
      if (plan.changes.length === 0) return result;
      applyRenamePlan(this.db, plan);
      for (const noteId of noteIds) indexNote(this.db, noteId);
      return result;
    });
  }

  moveTag(id: number, newParentId: number | null): Tag {
    this.ensureV2();
    transaction(this.db, () => {
      const rows = loadTagRows(this.db); const tag = rows.find((r) => r.id === id); if (!tag) throw new AppError('TAG_NOT_FOUND', `tag ${id} does not exist`);
      const parent = newParentId === null ? null : rows.find((r) => r.id === newParentId); if (newParentId !== null && !parent) throw new AppError('TAG_NOT_FOUND', `parent tag ${newParentId} does not exist`);
      const subtree = new Set<number>([id]);
      if (parent && subtree.has(parent.id)) throw new AppError('TAG_CYCLE', 'cannot move a tag under itself or its descendant');
      const delta = (parent ? parent.depth + 1 : 0) - tag.depth;
      const maxSubtreeDepth = Math.max(...rows.filter((r) => subtree.has(r.id)).map((r) => r.depth));
      if (maxSubtreeDepth + delta > 3) throw new AppError('TAG_DEPTH', 'tag depth cannot exceed 4 levels');
      const newRootPath = parent ? `${parent.path}/${tag.name}` : tag.name;
      if (parent) {
        const sibling = rows.find((r) => !subtree.has(r.id) && r.parentId === parent.id && r.name === tag.name);
        if (sibling) throw new AppError('TAG_EXISTS', `same-level tag '${tag.name}' already exists`);
      } else {
        const sibling = rows.find((r) => !subtree.has(r.id) && r.parentId === null && r.name === tag.name);
        if (sibling) throw new AppError('TAG_EXISTS', `same-level tag '${tag.name}' already exists`);
      }
      const outsidePaths = new Set(rows.filter((r) => !subtree.has(r.id)).map((r) => r.path));
      const updates = rows.filter((r) => subtree.has(r.id)).map((r) => ({ row: r, path: r.path === tag.path ? newRootPath : `${newRootPath}${r.path.slice(tag.path.length)}`, depth: r.depth + delta }));
      for (const update of updates) if (outsidePaths.has(update.path)) throw new AppError('TAG_EXISTS', `tag path '${update.path}' already exists`);
      this.db.prepare('UPDATE tags SET parent_id = ? WHERE id = ?').run(parent ? parent.id : null, id);
      const updateStmt = this.db.prepare('UPDATE tags SET path = ?, depth = ? WHERE id = ?');
      for (const update of updates.sort((a, b) => a.row.depth - b.row.depth)) updateStmt.run(update.path, update.depth, update.row.id);
      for (const noteId of this.affectedNoteIdsForTags([...subtree])) indexNote(this.db, noteId);
    });
    return this.listTags().find((t) => t.id === id)!;
  }

  rebuildSearch(): { indexed: number } { this.ensureV2(); return transaction(this.db, () => rebuildSearchIndex(this.db)); }

  listAttachments(noteId: number): AttachmentMeta[] {
    const rows = this.db.prepare('SELECT id, note_id, original_name, mime, byte_size FROM attachments WHERE note_id = ? ORDER BY id').all(noteId) as Array<Record<string, unknown>>;
    return rows.map((a) => ({ id: Number(a.id), noteId: Number(a.note_id), name: String(a.original_name), mime: String(a.mime), byteSize: Number(a.byte_size) }));
  }

  importAttachment(noteId: number, filePath: string, displayName?: string): AttachmentMeta {
    if (!this.db.prepare('SELECT 1 AS ok FROM notes WHERE id = ?').get(noteId)) throw new AppError('NOTE_NOT_FOUND', `note ${noteId} does not exist`);
    const stat = statSync(filePath); if (stat.size > MAX_ATTACHMENT) throw new AppError('ATTACHMENT_TOO_LARGE', 'attachment exceeds 8 MiB');
    const content = readFileSync(filePath); const name = (displayName ?? basename(filePath)).trim() || 'attachment.bin'; const mime = mimeForName(name);
    let info;
    if (this.isV2()) info = this.db.prepare('INSERT INTO attachments(note_id, original_name, mime, byte_size, content, sha256) VALUES (?, ?, ?, ?, ?, ?)').run(noteId, name, mime, content.length, content, createHash('sha256').update(content).digest('hex'));
    else info = this.db.prepare('INSERT INTO attachments(note_id, original_name, mime, byte_size, content) VALUES (?, ?, ?, ?, ?)').run(noteId, name, mime, content.length, content);
    return { id: Number(info.lastInsertRowid), noteId, name, mime, byteSize: content.length };
  }

  exportSingleMarkdown(noteId: number, outPath: string): { path: string; bytes: number; noteId: number } {
    const note = this.getNote(noteId); if (!note) throw new AppError('NOTE_NOT_FOUND', `note ${noteId} does not exist`);
    mkdirSync(dirname(outPath), { recursive: true }); const markdown = `# ${note.title}\n\n${note.body}\n`; writeFileSync(outPath, markdown, 'utf8');
    return { path: outPath, bytes: Buffer.byteLength(markdown), noteId };
  }

  exportZip(noteIds: number[], outPath: string): ZipExportResult { this.ensureV2(); return exportNotesZip(this.db, noteIds, outPath); }

  getSettings(): Settings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'settings'").get() as { value?: string } | undefined;
    if (!row?.value) return { ...DEFAULT_SETTINGS };
    try { return { ...DEFAULT_SETTINGS, ...(JSON.parse(row.value) as Partial<Settings>) }; } catch { return { ...DEFAULT_SETTINGS }; }
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch };
    if (next.theme !== 'light' && next.theme !== 'dark') throw new AppError('SETTING_INVALID', 'theme must be light or dark');
    next.fontSize = Math.max(12, Math.min(24, Number(next.fontSize) || DEFAULT_SETTINGS.fontSize));
    this.db.prepare("INSERT INTO settings(key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
    return next;
  }

  info(): Record<string, unknown> {
    const count = (table: string) => Number((this.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
    return { schemaVersion: schemaVersion(this.db), notebooks: count('notebooks'), notes: count('notes'), tags: count('tags'), attachments: count('attachments') };
  }
}

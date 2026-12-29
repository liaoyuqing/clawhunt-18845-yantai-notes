import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, extname, dirname } from 'node:path';
import { ensureSchema, transaction, type Db } from './db';
import {
  AppError, DEFAULT_SETTINGS, type AttachmentDetail, type AttachmentMeta, type CreateNoteInput,
  type ListNotesParams, type ListNotesResult, type NoteDetail, type NoteSummary, type Notebook,
  type Settings, type Tag, type UpdateNoteInput
} from './types';

const MAX_BODY = 2_000_000;
const MAX_ATTACHMENT = 8 * 1024 * 1024;

export function mimeForName(name: string): string {
  const ext = extname(name).toLowerCase();
  const map: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.csv': 'text/csv', '.zip': 'application/zip' };
  return map[ext] ?? 'application/octet-stream';
}

function likeEscape(value: string): string {
  return `%${value.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function snippetOf(body: string, length = 150): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length)}…` : flat;
}

export class NotesService {
  readonly db: Db;
  constructor(db: Db) {
    this.db = db;
    ensureSchema(db);
  }

  listNotebooks(): Notebook[] {
    const rows = this.db.prepare(`SELECT n.id, n.name, (SELECT COUNT(*) FROM notes x WHERE x.notebook_id = n.id) AS noteCount FROM notebooks n ORDER BY n.id`).all() as Array<{ id: number; name: string; noteCount: number }>;
    return rows.map((r) => ({ id: Number(r.id), name: r.name, noteCount: Number(r.noteCount) }));
  }

  listTags(): Tag[] {
    const rows = this.db.prepare(`SELECT t.id, t.name, (SELECT COUNT(DISTINCT nt.note_id) FROM note_tags nt WHERE nt.tag_id = t.id) AS noteCount FROM tags t ORDER BY t.name COLLATE NOCASE, t.id`).all() as Array<{ id: number; name: string; noteCount: number }>;
    return rows.map((r) => ({ id: Number(r.id), name: r.name, parentId: null, path: r.name, depth: 0, noteCount: Number(r.noteCount) }));
  }

  private tagsForNote(noteId: number): Tag[] {
    const rows = this.db.prepare(`SELECT t.id, t.name, (SELECT COUNT(DISTINCT nt2.note_id) FROM note_tags nt2 WHERE nt2.tag_id = t.id) AS noteCount FROM tags t JOIN note_tags nt ON nt.tag_id = t.id WHERE nt.note_id = ? ORDER BY t.name COLLATE NOCASE, t.id`).all(noteId) as Array<{ id: number; name: string; noteCount: number }>;
    return rows.map((r) => ({ id: Number(r.id), name: r.name, parentId: null, path: r.name, depth: 0, noteCount: Number(r.noteCount) }));
  }

  private summary(row: Record<string, unknown>, body: string): NoteSummary {
    const id = Number(row.id);
    return { id, notebookId: Number(row.notebook_id), notebookName: String(row.notebook_name ?? ''), title: String(row.title), snippet: snippetOf(body), updatedAt: String(row.updated_at), tags: this.tagsForNote(id) };
  }

  listNotes(params: ListNotesParams = {}): ListNotesResult {
    const limit = Math.max(1, Math.min(Number(params.limit ?? 30), 200));
    const offset = Math.max(0, Number(params.offset ?? 0));
    const where: string[] = [];
    const args: unknown[] = [];
    if (params.notebookId) { where.push('n.notebook_id = ?'); args.push(params.notebookId); }
    if (params.tagId) { where.push('EXISTS (SELECT 1 FROM note_tags f WHERE f.note_id = n.id AND f.tag_id = ?)'); args.push(params.tagId); }
    const query = String(params.query ?? '').trim();
    if (query) {
      where.push("(n.title LIKE ? ESCAPE '\\' OR n.body LIKE ? ESCAPE '\\')");
      args.push(likeEscape(query), likeEscape(query));
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS c FROM notes n ${clause}`).get(...args) as { c: number }).c);
    const rows = this.db.prepare(`SELECT n.id, n.notebook_id, n.title, n.body, n.updated_at, nb.name AS notebook_name FROM notes n JOIN notebooks nb ON nb.id = n.notebook_id ${clause} ORDER BY n.updated_at DESC, n.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as Array<Record<string, unknown>>;
    const items = rows.map((r) => this.summary(r, String(r.body)));
    return { items, total, limit, offset, hasMore: offset + items.length < total };
  }

  getNote(id: number): NoteDetail | null {
    const row = this.db.prepare('SELECT n.id, n.notebook_id, n.title, n.body, n.created_at, n.updated_at, nb.name AS notebook_name FROM notes n JOIN notebooks nb ON nb.id = n.notebook_id WHERE n.id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const summary = this.summary(row, String(row.body));
    const attachments = this.db.prepare('SELECT id, note_id, original_name, mime, byte_size, content FROM attachments WHERE note_id = ? ORDER BY id').all(id) as Array<Record<string, unknown>>;
    return {
      ...summary, body: String(row.body), createdAt: String(row.created_at),
      attachments: attachments.map((a) => ({ id: Number(a.id), noteId: Number(a.note_id), name: String(a.original_name), mime: String(a.mime), byteSize: Number(a.byte_size), dataBase64: Number(a.byte_size) <= 262144 ? Buffer.from(a.content as Uint8Array).toString('base64') : null })),
    };
  }

  private requireNotebook(id: number): void {
    if (!this.db.prepare('SELECT 1 AS ok FROM notebooks WHERE id = ?').get(id)) throw new AppError('NOTEBOOK_NOT_FOUND', `notebook ${id} does not exist`);
  }

  private replaceTags(noteId: number, tags: number[]): void {
    const unique = [...new Set(tags.map(Number))];
    for (const tagId of unique) {
      if (!this.db.prepare('SELECT 1 AS ok FROM tags WHERE id = ?').get(tagId)) throw new AppError('TAG_NOT_FOUND', `tag ${tagId} does not exist`);
    }
    this.db.prepare('DELETE FROM note_tags WHERE note_id = ?').run(noteId);
    const insert = this.db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES (?, ?)');
    for (const tagId of unique) insert.run(noteId, tagId);
  }

  createNote(input: CreateNoteInput): NoteDetail {
    const notebookId = Number(input.notebookId);
    this.requireNotebook(notebookId);
    const title = String(input.title ?? '未命名笔记').trim() || '未命名笔记';
    const body = String(input.body ?? '');
    if (title.length > 240) throw new AppError('TITLE_TOO_LONG', 'title must be at most 240 characters');
    if (body.length > MAX_BODY) throw new AppError('BODY_TOO_LONG', 'body is too large');
    const now = new Date().toISOString();
    const id = transaction(this.db, () => {
      const info = this.db.prepare('INSERT INTO notes(notebook_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(notebookId, title, body, now, now);
      const noteId = Number(info.lastInsertRowid);
      this.replaceTags(noteId, input.tags ?? []);
      return noteId;
    });
    return this.getNote(id)!;
  }

  updateNote(id: number, input: UpdateNoteInput): NoteDetail {
    const existing = this.getNote(id);
    if (!existing) throw new AppError('NOTE_NOT_FOUND', `note ${id} does not exist`);
    const title = input.title === undefined ? existing.title : String(input.title).trim() || '未命名笔记';
    const body = input.body === undefined ? existing.body : String(input.body);
    if (title.length > 240) throw new AppError('TITLE_TOO_LONG', 'title must be at most 240 characters');
    if (body.length > MAX_BODY) throw new AppError('BODY_TOO_LONG', 'body is too large');
    transaction(this.db, () => {
      this.db.prepare('UPDATE notes SET title = ?, body = ?, updated_at = ? WHERE id = ?').run(title, body, new Date().toISOString(), id);
      if (input.tags !== undefined) this.replaceTags(id, input.tags);
    });
    return this.getNote(id)!;
  }

  deleteNote(id: number): { deleted: boolean; id: number } {
    const info = this.db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    return { deleted: Number(info.changes) > 0, id };
  }

  createTag(name: string): Tag {
    const clean = String(name ?? '').trim();
    if (!clean) throw new AppError('TAG_NAME_REQUIRED', 'tag name is required');
    if (clean.length > 80) throw new AppError('TAG_NAME_TOO_LONG', 'tag name is too long');
    try {
      const info = this.db.prepare('INSERT INTO tags(name) VALUES (?)').run(clean);
      const id = Number(info.lastInsertRowid);
      return this.listTags().find((t) => t.id === id)!;
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new AppError('TAG_EXISTS', `tag '${clean}' already exists`);
      throw error;
    }
  }

  setNoteTags(noteId: number, tagIds: number[]): NoteDetail {
    if (!this.db.prepare('SELECT 1 AS ok FROM notes WHERE id = ?').get(noteId)) throw new AppError('NOTE_NOT_FOUND', `note ${noteId} does not exist`);
    transaction(this.db, () => this.replaceTags(noteId, tagIds));
    return this.getNote(noteId)!;
  }

  listAttachments(noteId: number): AttachmentMeta[] {
    const rows = this.db.prepare('SELECT id, note_id, original_name, mime, byte_size FROM attachments WHERE note_id = ? ORDER BY id').all(noteId) as Array<Record<string, unknown>>;
    return rows.map((a) => ({ id: Number(a.id), noteId: Number(a.note_id), name: String(a.original_name), mime: String(a.mime), byteSize: Number(a.byte_size) }));
  }

  importAttachment(noteId: number, filePath: string, displayName?: string): AttachmentMeta {
    if (!this.db.prepare('SELECT 1 AS ok FROM notes WHERE id = ?').get(noteId)) throw new AppError('NOTE_NOT_FOUND', `note ${noteId} does not exist`);
    const stat = statSync(filePath);
    if (stat.size > MAX_ATTACHMENT) throw new AppError('ATTACHMENT_TOO_LARGE', 'attachment exceeds 8 MiB');
    const content = readFileSync(filePath);
    const name = (displayName ?? basename(filePath)).trim() || 'attachment.bin';
    const info = this.db.prepare('INSERT INTO attachments(note_id, original_name, mime, byte_size, content) VALUES (?, ?, ?, ?, ?)').run(noteId, name, mimeForName(name), content.length, content);
    return { id: Number(info.lastInsertRowid), noteId, name, mime: mimeForName(name), byteSize: content.length };
  }

  exportSingleMarkdown(noteId: number, outPath: string): { path: string; bytes: number; noteId: number } {
    const note = this.getNote(noteId);
    if (!note) throw new AppError('NOTE_NOT_FOUND', `note ${noteId} does not exist`);
    mkdirSync(dirname(outPath), { recursive: true });
    const markdown = `# ${note.title}\n\n${note.body}\n`;
    writeFileSync(outPath, markdown, 'utf8');
    return { path: outPath, bytes: Buffer.byteLength(markdown), noteId };
  }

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
    const version = Number((this.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value?: string }).value ?? 0);
    return { schemaVersion: version, notebooks: count('notebooks'), notes: count('notes'), tags: count('tags'), attachments: count('attachments') };
  }
}

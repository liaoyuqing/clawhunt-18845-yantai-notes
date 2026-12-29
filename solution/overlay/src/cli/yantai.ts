#!/usr/bin/env node
import { resolve } from 'node:path';
import { openDatabase } from '../core/db';
import { inspectMigration, migrateToV2 } from '../core/migration';
import { NotesService } from '../core/notesService';
import { seedDatabase, seedSamples } from '../core/seed';
import { AppError, type BulkRenameSpec } from '../core/types';

function parse(argv: string[]): { command: string; flags: Record<string, string | true> } {
  const command = argv[0] ?? ''; const flags: Record<string, string | true> = {};
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i]; if (!token.startsWith('--')) throw new AppError('ARG_INVALID', `unexpected argument: ${token}`);
    const body = token.slice(2); const eq = body.indexOf('=');
    if (eq >= 0) { flags[body.slice(0, eq)] = body.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { flags[body] = next; i += 1; } else flags[body] = true;
  }
  return { command, flags };
}
function text(flags: Record<string, string | true>, key: string, fallback?: string): string | undefined {
  const value = flags[key]; if (value === undefined) return fallback; if (value === true) throw new AppError('ARG_MISSING', `--${key} requires a value`); return value;
}
function num(flags: Record<string, string | true>, key: string, fallback?: number): number | undefined {
  const value = text(flags, key); if (value === undefined) return fallback; const n = Number(value); if (!Number.isFinite(n)) throw new AppError('ARG_INVALID', `--${key} must be a number`); return n;
}
function idList(value: string | undefined): number[] | undefined {
  if (value === undefined) return undefined;
  return value.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const n = Number(s); if (!Number.isFinite(n)) throw new AppError('ARG_INVALID', 'expected comma-separated numeric ids'); return n; });
}
function requireDb(flags: Record<string, string | true>): string { const dbPath = text(flags, 'db'); if (!dbPath) throw new AppError('ARG_MISSING', '--db is required'); return resolve(dbPath); }
function parseSpec(raw: string | undefined): BulkRenameSpec {
  if (!raw) throw new AppError('ARG_MISSING', '--spec is required');
  try { const parsed = JSON.parse(raw) as BulkRenameSpec; if (!parsed || typeof parsed !== 'object') throw new Error('not an object'); return parsed; }
  catch (error) { throw new AppError('ARG_INVALID', `--spec must be valid JSON: ${(error as Error).message}`); }
}
function out(data: unknown): void { process.stdout.write(`${JSON.stringify({ ok: true, data })}\n`); }

function main(): void {
  const { command, flags } = parse(process.argv.slice(2));
  if (command === 'seed') {
    const db = openDatabase(requireDb(flags));
    try { out(seedDatabase(db, { noteCount: num(flags, 'notes', 120), tagCount: num(flags, 'tags', 18), attachmentCount: num(flags, 'attachments', 30), seed: num(flags, 'seed', 18845) })); } finally { db.close(); }
    return;
  }
  if (command === 'seed-samples') {
    const dir = text(flags, 'dir'); if (!dir) throw new AppError('ARG_MISSING', '--dir is required');
    out({ samples: seedSamples(resolve(dir), num(flags, 'count', 6)!) }); return;
  }
  const dbPath = requireDb(flags); const db = openDatabase(dbPath);
  try {
    if (command === 'migrate-status') { out(inspectMigration(db)); return; }
    if (command === 'migrate') {
      const dir = text(flags, 'backup-dir'); if (!dir) throw new AppError('ARG_MISSING', '--backup-dir is required');
      out(migrateToV2(db, { backupDir: resolve(dir) })); return;
    }
    const service = new NotesService(db); let data: unknown;
    switch (command) {
      case 'list-notes': data = service.listNotes({ notebookId: num(flags, 'notebook'), tagId: num(flags, 'tag'), query: text(flags, 'query'), limit: num(flags, 'limit', 30), offset: num(flags, 'offset', 0) }); break;
      case 'get-note': { const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required'); data = service.getNote(id); if (!data) throw new AppError('NOTE_NOT_FOUND', `note ${id} does not exist`); break; }
      case 'create-note': { const notebookId = num(flags, 'notebook'); if (notebookId === undefined) throw new AppError('ARG_MISSING', '--notebook is required'); data = service.createNote({ notebookId, title: text(flags, 'title'), body: text(flags, 'body'), tags: idList(text(flags, 'tags')) }); break; }
      case 'update-note': { const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required'); data = service.updateNote(id, { title: text(flags, 'title'), body: text(flags, 'body'), tags: idList(text(flags, 'tags')) }); break; }
      case 'delete-note': { const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required'); data = service.deleteNote(id); break; }
      case 'list-tags': data = service.listTags(); break;
      case 'create-tag': { const name = text(flags, 'name'); if (!name) throw new AppError('ARG_MISSING', '--name is required'); const parentRaw = flags.parent === undefined ? undefined : num(flags, 'parent'); data = service.createTag(name, parentRaw); break; }
      case 'set-note-tags': { const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required'); data = service.setNoteTags(id, idList(text(flags, 'tags')) ?? []); break; }
      case 'import-attachment': { const note = num(flags, 'note'); const file = text(flags, 'file'); if (note === undefined || !file) throw new AppError('ARG_MISSING', '--note and --file are required'); data = service.importAttachment(note, resolve(file), text(flags, 'name')); break; }
      case 'export-md': { const note = num(flags, 'note'); const outPath = text(flags, 'out'); if (note === undefined || !outPath) throw new AppError('ARG_MISSING', '--note and --out are required'); data = service.exportSingleMarkdown(note, resolve(outPath)); break; }
      case 'get-settings': data = service.getSettings(); break;
      case 'save-settings': { const patch: { theme?: 'light' | 'dark'; fontSize?: number } = {}; if (flags.theme !== undefined) patch.theme = text(flags, 'theme') as 'light' | 'dark'; if (flags['font-size'] !== undefined) patch.fontSize = num(flags, 'font-size'); data = service.saveSettings(patch); break; }
      case 'info': data = service.info(); break;
      case 'search': data = service.search({ query: text(flags, 'query', ''), notebookId: num(flags, 'notebook'), tagId: num(flags, 'tag'), limit: num(flags, 'limit', 20), offset: num(flags, 'offset', 0) }); break;
      case 'rebuild-search': data = service.rebuildSearch(); break;
      case 'move-tag': {
        const id = num(flags, 'id'); const parentRaw = text(flags, 'parent'); if (id === undefined || parentRaw === undefined) throw new AppError('ARG_MISSING', '--id and --parent are required');
        const parentId = parentRaw === 'none' ? null : Number(parentRaw); if (parentId !== null && !Number.isFinite(parentId)) throw new AppError('ARG_INVALID', '--parent must be a numeric id or none');
        data = service.moveTag(id, parentId); break;
      }
      case 'preview-bulk-rename': data = service.previewBulkRename(parseSpec(text(flags, 'spec'))); break;
      case 'bulk-rename': data = service.bulkRename(parseSpec(text(flags, 'spec'))); break;
      case 'export-zip': {
        const outPath = text(flags, 'out'); if (!outPath) throw new AppError('ARG_MISSING', '--out is required');
        const ids = [...(idList(text(flags, 'notes')) ?? []), ...(num(flags, 'note') !== undefined ? [num(flags, 'note')!] : [])];
        if (ids.length === 0) throw new AppError('ARG_MISSING', '--note or --notes is required'); data = service.exportZip(ids, resolve(outPath)); break;
      }
      default: throw new AppError('UNKNOWN_COMMAND', `unknown command: ${command}`);
    }
    out(data);
  } finally { db.close(); }
}

try { main(); } catch (error) {
  const err = error as Error & { code?: string };
  process.stderr.write(`${JSON.stringify({ ok: false, error: { code: err.code ?? 'ERROR', message: err.message } })}\n`);
  process.exitCode = 1;
}

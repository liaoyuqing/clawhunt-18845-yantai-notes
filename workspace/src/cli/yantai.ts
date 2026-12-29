#!/usr/bin/env node
import { resolve } from 'node:path';
import { openDatabase, schemaVersion } from '../core/db';
import { NotesService } from '../core/notesService';
import { seedDatabase, seedSamples } from '../core/seed';
import { AppError } from '../core/types';

interface Parsed { command: string; flags: Record<string, string | true>; }
function parse(argv: string[]): Parsed {
  const command = argv[0] ?? '';
  const flags: Record<string, string | true> = {};
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) throw new AppError('ARG_INVALID', `unexpected argument: ${token}`);
    const body = token.slice(2);
    const eq = body.indexOf('=');
    if (eq >= 0) { flags[body.slice(0, eq)] = body.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { flags[body] = next; i += 1; } else { flags[body] = true; }
  }
  return { command, flags };
}
function text(flags: Record<string, string | true>, key: string, fallback?: string): string | undefined {
  const value = flags[key];
  if (value === undefined) return fallback;
  if (value === true) throw new AppError('ARG_MISSING', `--${key} requires a value`);
  return value;
}
function num(flags: Record<string, string | true>, key: string, fallback?: number): number | undefined {
  const value = text(flags, key);
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new AppError('ARG_INVALID', `--${key} must be a number`);
  return n;
}
function bool(flags: Record<string, string | true>, key: string): boolean { return flags[key] === true || flags[key] === 'true' || flags[key] === '1'; }
function idList(value: string | undefined): number[] | undefined {
  if (value === undefined) return undefined;
  return value.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const n = Number(s); if (!Number.isFinite(n)) throw new AppError('ARG_INVALID', 'expected comma-separated numeric ids'); return n; });
}

function requireDb(flags: Record<string, string | true>): string {
  const dbPath = text(flags, 'db');
  if (!dbPath) throw new AppError('ARG_MISSING', '--db is required');
  return resolve(dbPath);
}

function main(): void {
  const { command, flags } = parse(process.argv.slice(2));
  if (command === 'seed') {
    const dbPath = requireDb(flags);
    const db = openDatabase(dbPath);
    try {
      const summary = seedDatabase(db, { noteCount: num(flags, 'notes', 120), tagCount: num(flags, 'tags', 18), attachmentCount: num(flags, 'attachments', 30), seed: num(flags, 'seed', 18845) });
      process.stdout.write(`${JSON.stringify({ ok: true, data: summary })}\n`);
    } finally { db.close(); }
    return;
  }
  if (command === 'seed-samples') {
    const dir = text(flags, 'dir'); if (!dir) throw new AppError('ARG_MISSING', '--dir is required');
    const samples = seedSamples(resolve(dir), num(flags, 'count', 6)!);
    process.stdout.write(`${JSON.stringify({ ok: true, data: { samples } })}\n`);
    return;
  }
  const dbPath = requireDb(flags);
  const db = openDatabase(dbPath);
  try {
    const service = new NotesService(db);
    let data: unknown;
    switch (command) {
      case 'list-notes': {
        data = service.listNotes({ notebookId: num(flags, 'notebook'), tagId: num(flags, 'tag'), query: text(flags, 'query'), limit: num(flags, 'limit', 30), offset: num(flags, 'offset', 0) });
        break;
      }
      case 'get-note': {
        const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required');
        data = service.getNote(id); if (!data) throw new AppError('NOTE_NOT_FOUND', `note ${id} does not exist`);
        break;
      }
      case 'create-note': {
        const notebookId = num(flags, 'notebook'); if (notebookId === undefined) throw new AppError('ARG_MISSING', '--notebook is required');
        data = service.createNote({ notebookId, title: text(flags, 'title'), body: text(flags, 'body'), tags: idList(text(flags, 'tags')) });
        break;
      }
      case 'update-note': {
        const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required');
        data = service.updateNote(id, { title: text(flags, 'title'), body: text(flags, 'body'), tags: idList(text(flags, 'tags')) });
        break;
      }
      case 'delete-note': {
        const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required');
        data = service.deleteNote(id);
        break;
      }
      case 'list-tags': data = service.listTags(); break;
      case 'create-tag': {
        const name = text(flags, 'name'); if (!name) throw new AppError('ARG_MISSING', '--name is required');
        data = service.createTag(name);
        break;
      }
      case 'set-note-tags': {
        const id = num(flags, 'id'); if (id === undefined) throw new AppError('ARG_MISSING', '--id is required');
        data = service.setNoteTags(id, idList(text(flags, 'tags')) ?? []);
        break;
      }
      case 'import-attachment': {
        const note = num(flags, 'note'); const file = text(flags, 'file');
        if (note === undefined || !file) throw new AppError('ARG_MISSING', '--note and --file are required');
        data = service.importAttachment(note, resolve(file), text(flags, 'name'));
        break;
      }
      case 'export-md': {
        const note = num(flags, 'note'); const out = text(flags, 'out');
        if (note === undefined || !out) throw new AppError('ARG_MISSING', '--note and --out are required');
        data = service.exportSingleMarkdown(note, resolve(out));
        break;
      }
      case 'get-settings': data = service.getSettings(); break;
      case 'save-settings': {
        const patch: { theme?: 'light' | 'dark'; fontSize?: number } = {};
        if (flags.theme !== undefined) patch.theme = text(flags, 'theme') as 'light' | 'dark';
        if (flags['font-size'] !== undefined) patch.fontSize = num(flags, 'font-size');
        data = service.saveSettings(patch);
        break;
      }
      case 'info': data = service.info(); break;
      default: throw new AppError('UNKNOWN_COMMAND', `unknown command: ${command}`);
    }
    process.stdout.write(`${JSON.stringify({ ok: true, data })}\n`);
  } finally { db.close(); }
}

try { main(); } catch (error) {
  const err = error as Error & { code?: string };
  process.stderr.write(`${JSON.stringify({ ok: false, error: { code: err.code ?? 'ERROR', message: err.message } })}\n`);
  process.exitCode = 1;
}

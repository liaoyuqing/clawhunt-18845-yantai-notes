// High-level domain helpers expressed purely through the public CLI contract.
import fs from 'node:fs';
import path from 'node:path';
import { TestFailure, assert, assertEqual, assertIncludes, listItems, listTotal, readZipFile, sleep, snapshotDir } from './common.mjs';

export const DEFAULT_SEED = { notes: 120, tags: 18, attachments: 30, seed: 18845 };

export function seedDb(t, db, opts = {}) {
  const { notes = 120, tags = 18, attachments = 30, seed = 18845 } = opts;
  return t.ok(['seed', '--db', db, '--notes', String(notes), '--tags', String(tags), '--attachments', String(attachments), '--seed', String(seed)], { timeout: 180000 });
}

export function migrateDb(t, db, opts = {}) {
  const backupDir = opts.backupDir ?? path.join(path.dirname(db), 'backups');
  return t.ok(['migrate', '--db', db, '--backup-dir', backupDir], { env: opts.env ?? {}, timeout: 180000 });
}

export async function tryMigrate(t, db) {
  const backupDir = path.join(path.dirname(db), 'backups');
  const result = await t.cli(['migrate', '--db', db, '--backup-dir', backupDir], { timeout: 120000 });
  return result.code === 0;
}

export async function seedV2(t, opts = {}) {
  const db = opts.db ?? t.dbPath;
  await seedDb(t, db, opts.seedOpts ?? {});
  await migrateDb(t, db, { backupDir: opts.backupDir ?? t.backupDir });
  return db;
}

export function getInfo(t, db = t.dbPath) { return t.ok(['info', '--db', db]); }
export function migrateStatus(t, db = t.dbPath) { return t.ok(['migrate-status', '--db', db]); }
export function getNote(t, db, id) { return t.ok(['get-note', '--db', db, '--id', String(id)]); }
export function listTags(t, db = t.dbPath) { return t.ok(['list-tags', '--db', db]); }

export function listNotes(t, db, opts = {}) {
  const args = ['list-notes', '--db', db];
  if (opts.notebook !== undefined) args.push('--notebook', String(opts.notebook));
  if (opts.tag !== undefined) args.push('--tag', String(opts.tag));
  if (opts.query !== undefined) args.push('--query', String(opts.query));
  if (opts.limit !== undefined) args.push('--limit', String(opts.limit));
  if (opts.offset !== undefined) args.push('--offset', String(opts.offset));
  return t.ok(args);
}

export function extractNoteId(data) {
  if (data && typeof data === 'object') {
    if (typeof data.id === 'number' || typeof data.id === 'string') return Number(data.id);
    if (data.note && (typeof data.note.id === 'number' || typeof data.note.id === 'string')) return Number(data.note.id);
    if (data.noteId !== undefined) return Number(data.noteId);
    if (data.item && data.item.id !== undefined) return Number(data.item.id);
  }
  return null;
}

export async function findNoteByTitle(t, db, title) {
  const data = await listNotes(t, db, { query: title, limit: 100 });
  const items = listItems(data);
  return items.find((item) => item.title === title) ?? null;
}

export async function createNote(t, db, { notebook = 1, title, body = '', tags } = {}) {
  const args = ['create-note', '--db', db, '--notebook', String(notebook), '--title', title, '--body', body];
  if (Array.isArray(tags)) args.push('--tags', tags.join(','));
  const data = await t.ok(args);
  let id = extractNoteId(data);
  if (!Number.isFinite(id)) {
    const found = await findNoteByTitle(t, db, title);
    if (found) id = Number(found.id);
  }
  if (!Number.isFinite(id)) throw new TestFailure(`create-note did not yield an id for title ${JSON.stringify(title)} (response: ${JSON.stringify(data).slice(0, 300)})`);
  return id;
}

export function updateNote(t, db, id, { title, body, tags } = {}) {
  const args = ['update-note', '--db', db, '--id', String(id)];
  if (title !== undefined) args.push('--title', title);
  if (body !== undefined) args.push('--body', body);
  if (tags !== undefined) args.push('--tags', tags.join(','));
  return t.ok(args);
}

export function deleteNote(t, db, id) { return t.ok(['delete-note', '--db', db, '--id', String(id)]); }
export function setNoteTags(t, db, id, tagIds) { return t.ok(['set-note-tags', '--db', db, '--id', String(id), '--tags', tagIds.join(',')]); }

export function tagById(tags, id) {
  const found = tags.find((tag) => Number(tag.id) === Number(id));
  if (!found) throw new Error(`tag id ${id} not found in list-tags`);
  return found;
}

export function tagByPath(tags, tagPath) {
  const found = tags.find((tag) => tag.path === tagPath);
  if (!found) throw new Error(`tag path ${JSON.stringify(tagPath)} not found; have: ${tags.map((x) => x.path).join(', ')}`);
  return found;
}

export async function createTag(t, db, { name, parent } = {}) {
  const args = ['create-tag', '--db', db, '--name', name];
  if (parent !== undefined && parent !== null) args.push('--parent', String(parent));
  const data = await t.ok(args);
  let id = data && typeof data === 'object' ? Number(data.id ?? data.tag?.id) : NaN;
  const tags = await listTags(t, db);
  if (!Number.isFinite(id)) {
    let fullPath = name.trim();
    if (parent !== undefined && parent !== null) {
      const parentTag = tagById(tags, parent);
      fullPath = `${parentTag.path}/${fullPath}`;
    }
    const found = tags.find((tag) => tag.path === fullPath);
    if (found) id = Number(found.id);
  }
  if (!Number.isFinite(id)) throw new TestFailure(`create-tag did not yield an id for ${name} (response: ${JSON.stringify(data).slice(0, 300)})`);
  return tagById(tags, id);
}

export function moveTag(t, db, id, parent) {
  return t.ok(['move-tag', '--db', db, '--id', String(id), '--parent', String(parent)]);
}

export function previewBulk(t, db, spec) {
  return t.ok(['preview-bulk-rename', '--db', db, '--spec', JSON.stringify(spec)]);
}

export function applyBulk(t, db, spec) {
  return t.ok(['bulk-rename', '--db', db, '--spec', JSON.stringify(spec)]);
}

export function search(t, db, query, opts = {}) {
  const args = ['search', '--db', db, '--query', query];
  if (opts.notebook !== undefined) args.push('--notebook', String(opts.notebook));
  if (opts.tag !== undefined) args.push('--tag', String(opts.tag));
  if (opts.limit !== undefined) args.push('--limit', String(opts.limit));
  if (opts.offset !== undefined) args.push('--offset', String(opts.offset));
  return t.ok(args);
}

export function rebuildSearch(t, db) { return t.ok(['rebuild-search', '--db', db]); }

export function exportZip(t, db, { note, notes, out } = {}) {
  const args = ['export-zip', '--db', db, '--out', out];
  if (note !== undefined) args.push('--note', String(note));
  if (Array.isArray(notes)) args.push('--notes', notes.join(','));
  return t.ok(args, { timeout: 60000 });
}

export function importAttachment(t, db, note, file, name) {
  const args = ['import-attachment', '--db', db, '--note', String(note), '--file', file];
  if (name !== undefined) args.push('--name', name);
  return t.ok(args);
}

export function backupFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.sqlite')).map((f) => path.join(dir, f)).sort();
}

export function zipMap(file) {
  return readZipFile(file);
}

export function zipManifest(map) {
  const entry = map.get('manifest.json');
  if (!entry) throw new TestFailure(`manifest.json missing from ZIP; entries: ${[...map.keys()].join(', ')}`);
  return JSON.parse(entry.data.toString('utf8'));
}

export function zipEntriesExcludingDirs(map) {
  return [...map.keys()].filter((name) => !name.endsWith('/'));
}

export function assertNoDirEscapes(entryNames) {
  for (const name of entryNames) {
    assert(!name.startsWith('/') && !name.includes('\\') && !name.split('/').includes('..'), `ZIP entry name is not a clean relative POSIX path: ${name}`);
  }
}

export function scoreOrderIssues(items, { legacy = false } = {}) {
  const issues = [];
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1];
    const b = items[i];
    if (!legacy) {
      if (typeof a.score === 'number' && typeof b.score === 'number' && b.score > a.score) {
        issues.push(`score increased at ${i}: ${a.score} -> ${b.score}`);
      }
      if (a.score === b.score) {
        if (a.updatedAt !== b.updatedAt) {
          if (!(String(a.updatedAt) >= String(b.updatedAt))) issues.push(`same score but updatedAt not descending at ${i}: ${a.updatedAt} -> ${b.updatedAt}`);
        } else if (!(Number(a.id) < Number(b.id))) {
          issues.push(`same score+updatedAt but id not ascending at ${i}: ${a.id} -> ${b.id}`);
        }
      }
    } else {
      if (a.updatedAt !== b.updatedAt) {
        if (!(String(a.updatedAt) >= String(b.updatedAt))) issues.push(`legacy updatedAt not descending at ${i}: ${a.updatedAt} -> ${b.updatedAt}`);
      } else if (!(Number(a.id) > Number(b.id))) {
        issues.push(`legacy same updatedAt but id not descending at ${i}: ${a.id} -> ${b.id}`);
      }
    }
  }
  return issues;
}

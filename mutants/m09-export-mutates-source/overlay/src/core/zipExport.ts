import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import type { Db } from './db';
import { AppError, type ZipExportResult } from './types';

export interface ExportNoteRow { id: number; title: string; body: string; }
export interface AttachmentRow { id: number; name: string; mime: string; byteSize: number; sha256: string; content: Uint8Array; }

function sha256Hex(bytes: Uint8Array): string { return createHash('sha256').update(Buffer.from(bytes)).digest('hex'); }

export function encodeAttachmentSegment(name: string): string {
  return encodeURIComponent(name).replace(/[()'!*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

function splitExt(name: string): { stem: string; ext: string } {
  const index = name.lastIndexOf('.');
  if (index <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, index), ext: name.slice(index) };
}

export function exportNotesZip(db: Db, noteIds: number[], outPath: string): ZipExportResult {
  const ids = [...new Set(noteIds.map(Number))].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (ids.length === 0) throw new AppError('ARG_INVALID', 'at least one note id is required');
  const notes: ExportNoteRow[] = [];
  const noteStmt = db.prepare('SELECT id, title, body FROM notes WHERE id = ?');
  for (const id of ids) {
    const row = noteStmt.get(id) as ExportNoteRow | undefined;
    if (!row) throw new AppError('NOTE_NOT_FOUND', `note ${id} does not exist`);
    notes.push({ id: Number(row.id), title: String(row.title), body: String(row.body) });
  }

  const attachmentStmt = db.prepare('SELECT id, note_id, original_name, mime, byte_size, content FROM attachments WHERE id = ?');
  const referencedIds = new Set<number>();
  const refsByNote = new Map<number, number[]>();
  const sourceNotesByAttachment = new Map<number, Set<number>>();
  const missing: ZipExportResult['missing'] = [];
  const missingKeys = new Set<string>();
  const attachmentRows = new Map<number, AttachmentRow>();
  for (const note of notes) {
    const refs: number[] = [];
    for (const match of note.body.matchAll(/attachment:\/\/(\d+)/g)) {
      const attachmentId = Number(match[1]); refs.push(attachmentId); referencedIds.add(attachmentId);
      let sources = sourceNotesByAttachment.get(attachmentId); if (!sources) { sources = new Set<number>(); sourceNotesByAttachment.set(attachmentId, sources); }
      sources.add(note.id);
      const row = attachmentStmt.get(attachmentId) as Record<string, unknown> | undefined;
      if (!row) {
        const key = `${note.id}:${attachmentId}`;
        if (!missingKeys.has(key)) { missingKeys.add(key); missing.push({ noteId: note.id, attachmentId, reference: `attachment://${attachmentId}` }); }
        continue;
      }
      if (!attachmentRows.has(attachmentId)) {
        const content = Buffer.from(row.content as Uint8Array);
        attachmentRows.set(attachmentId, {
          id: attachmentId, name: String(row.original_name), mime: String(row.mime), byteSize: Number(row.byte_size),
          sha256: sha256Hex(content), content: new Uint8Array(content),
        });
      }
    }
    refsByNote.set(note.id, refs);
  }

  const hashesByName = new Map<string, Set<string>>();
  for (const attachment of attachmentRows.values()) {
    let set = hashesByName.get(attachment.name); if (!set) { set = new Set<string>(); hashesByName.set(attachment.name, set); }
    set.add(attachment.sha256);
  }
  const fileByAttachment = new Map<number, string>();
  const usedNameToHash = new Map<string, string>();
  const files = new Map<string, { content: Uint8Array; sha256: string }>();
  for (const attachment of [...attachmentRows.values()].sort((a, b) => a.id - b.id)) {
    const collides = (hashesByName.get(attachment.name)?.size ?? 0) > 1;
    const { stem, ext } = splitExt(attachment.name);
    let candidate = collides ? `${stem}-${attachment.sha256.slice(0, 8)}${ext}` : attachment.name;
    let suffix = 2;
    while (usedNameToHash.has(candidate) && usedNameToHash.get(candidate) !== attachment.sha256) {
      candidate = `${stem}${collides ? `-${attachment.sha256.slice(0, 8)}` : ''}-${suffix}${ext}`; suffix += 1;
    }
    usedNameToHash.set(candidate, attachment.sha256);
    files.set(candidate, { content: attachment.content, sha256: attachment.sha256 });
    fileByAttachment.set(attachment.id, candidate);
  }

  const entries: Record<string, Uint8Array> = {};
  const manifestNotes: Array<{ id: number; title: string; file: string }> = [];
  for (const note of notes) {
    let body = note.body;
    for (const refId of refsByNote.get(note.id) ?? []) {
      const fileName = fileByAttachment.get(refId);
      if (!fileName) continue;
      body = body.split(`attachment://${refId}`).join(`../attachments/${encodeAttachmentSegment(fileName)}`);
    }
    const rel = `notes/note-${note.id}.md`;
    entries[rel] = strToU8(`# ${note.title}\n\n${body}\n`);
    db.prepare('UPDATE notes SET body = ? WHERE id = ?').run(body, note.id);
    manifestNotes.push({ id: note.id, title: note.title, file: rel });
  }
  for (const [fileName, file] of [...files.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en'))) {
    entries[`attachments/${encodeAttachmentSegment(fileName)}`] = file.content;
  }
  const manifestAttachments = [...attachmentRows.values()].sort((a, b) => a.id - b.id).map((a) => ({
    id: a.id, name: a.name, file: `attachments/${encodeAttachmentSegment(fileByAttachment.get(a.id) ?? a.name)}`, sha256: a.sha256,
    noteIds: [...(sourceNotesByAttachment.get(a.id) ?? [])].sort((x, y) => x - y),
    sourceNoteIds: [...(sourceNotesByAttachment.get(a.id) ?? [])].sort((x, y) => x - y),
  }));
  const manifest = {
    version: 1, notes: manifestNotes, attachments: manifestAttachments,
    missing: [...missing].sort((a, b) => a.noteId - b.noteId || a.attachmentId - b.attachmentId),
  };
  entries['manifest.json'] = strToU8(`${JSON.stringify(manifest, null, 2)}\n`);
  const zipped = zipSync(entries, { level: 6 });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, zipped);
  return { out: outPath, noteCount: notes.length, attachmentCount: files.size, missing: manifest.missing };
}
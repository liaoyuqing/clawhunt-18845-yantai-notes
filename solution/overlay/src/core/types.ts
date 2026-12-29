export type SearchField = 'title' | 'body' | 'tags';

export interface Notebook { id: number; name: string; noteCount: number; }
export interface Tag { id: number; name: string; parentId: number | null; path: string; depth: number; noteCount: number; }
export interface AttachmentMeta { id: number; noteId: number; name: string; mime: string; byteSize: number; }
export interface AttachmentDetail extends AttachmentMeta { dataBase64: string | null; }
export interface NoteSummary {
  id: number; notebookId: number; notebookName: string; title: string; snippet: string;
  updatedAt: string; tags: Tag[];
}
export interface SearchItem extends NoteSummary { score: number; matchedFields: SearchField[]; }
export interface SearchResult { items: SearchItem[]; total: number; limit: number; offset: number; hasMore: boolean; }
export interface NoteDetail extends NoteSummary { body: string; createdAt: string; attachments: AttachmentDetail[]; }
export interface ListNotesParams { notebookId?: number | null; tagId?: number | null; query?: string; limit?: number; offset?: number; }
export interface CreateNoteInput { notebookId: number; title?: string; body?: string; tags?: number[]; }
export interface UpdateNoteInput { title?: string; body?: string; tags?: number[]; }
export interface Settings { theme: 'light' | 'dark'; fontSize: number; }
export const DEFAULT_SETTINGS: Settings = { theme: 'light', fontSize: 15 };

export interface BulkRenameTagItem { tagId: number; newName: string; }
export type BulkRenameSpec =
  | { mode: 'tags'; items: BulkRenameTagItem[] }
  | { mode: 'path'; fromPath: string; newName: string };
export interface BulkRenameChange { tagId: number; fromPath: string; toPath: string; }
export interface BulkRenameConflict { code: string; message: string; tagId?: number; path?: string; }
export interface BulkRenamePreview {
  applied: boolean; affectedNotes: number; noteIds: number[];
  changes: BulkRenameChange[]; conflicts: BulkRenameConflict[];
}
export interface MigrationStatus { currentVersion: number; targetVersion: number; pending: string[]; }
export interface MigrationItem { key: string; label: string; }
export interface MigrationResult { from: number; to: number; applied: boolean; backupPath: string | null; items: MigrationItem[]; }
export interface ZipExportResult { out: string; noteCount: number; attachmentCount: number; missing: Array<{ noteId: number; attachmentId: number; reference: string }>; }

export class AppError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.name = 'AppError'; this.code = code; }
}

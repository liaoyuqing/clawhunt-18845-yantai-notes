export type SearchField = 'title' | 'body' | 'tags';

export interface Notebook { id: number; name: string; noteCount: number; }
export interface Tag { id: number; name: string; parentId: number | null; path: string; depth: number; noteCount: number; }
export interface AttachmentMeta { id: number; noteId: number; name: string; mime: string; byteSize: number; }
export interface AttachmentDetail extends AttachmentMeta { dataBase64: string | null; }
export interface NoteSummary {
  id: number; notebookId: number; notebookName: string; title: string; snippet: string;
  updatedAt: string; tags: Tag[];
}
export interface NoteDetail extends NoteSummary { body: string; createdAt: string; attachments: AttachmentDetail[]; }
export interface ListNotesParams { notebookId?: number | null; tagId?: number | null; query?: string; limit?: number; offset?: number; }
export interface ListNotesResult { items: NoteSummary[]; total: number; limit: number; offset: number; hasMore: boolean; }
export interface CreateNoteInput { notebookId: number; title?: string; body?: string; tags?: number[]; }
export interface UpdateNoteInput { title?: string; body?: string; tags?: number[]; }
export interface Settings { theme: 'light' | 'dark'; fontSize: number; }
export const DEFAULT_SETTINGS: Settings = { theme: 'light', fontSize: 15 };

export class AppError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.name = 'AppError'; this.code = code; }
}

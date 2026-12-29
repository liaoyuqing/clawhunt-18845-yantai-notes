export interface Tag { id: number; name: string; parentId: number | null; path: string; depth: number; noteCount: number; }
export interface Notebook { id: number; name: string; noteCount: number; }
export interface Attachment { id: number; noteId: number; name: string; mime: string; byteSize: number; dataBase64: string | null; }
export type SearchField = 'title' | 'body' | 'tags';
export interface NoteSummary { id: number; notebookId: number; notebookName: string; title: string; snippet: string; updatedAt: string; tags: Tag[]; }
export interface SearchItem extends NoteSummary { score: number; matchedFields: SearchField[]; }
export interface NoteDetail extends NoteSummary { body: string; createdAt: string; attachments: Attachment[]; }
export interface Settings { theme: 'light' | 'dark'; fontSize: number; }
export interface ListResult { items: SearchItem[]; total: number; limit: number; offset: number; hasMore: boolean; }
export interface MigrationRuntime {
  ok: boolean; currentVersion: number; targetVersion: number; applied: boolean;
  backupPath: string | null; pending: string[]; error: string | null; restoreHint: string | null;
}
export interface BootData { notebooks: Notebook[]; tags: Tag[]; settings: Settings; appVersion: string; schemaVersion: number; migration: MigrationRuntime; }
export interface BulkRenameTagItem { tagId: number; newName: string; }
export type BulkRenameSpec = { mode: 'tags'; items: BulkRenameTagItem[] } | { mode: 'path'; fromPath: string; newName: string };
export interface BulkRenameChange { tagId: number; fromPath: string; toPath: string; }
export interface BulkRenameConflict { code: string; message: string; tagId?: number; path?: string; }
export interface BulkRenamePreview { applied: boolean; affectedNotes: number; noteIds: number[]; changes: BulkRenameChange[]; conflicts: BulkRenameConflict[]; }
export interface ExportZipResult { canceled: boolean; out?: string; fileName?: string; noteCount?: number; attachmentCount?: number; missing?: Array<{ noteId: number; attachmentId: number; reference: string }>; }
export type CommandId = 'new' | 'save' | 'focusSearch' | 'export' | 'toggleTags';

export interface YantaiApi {
  version: string; boot(): Promise<BootData>;
  search: { query(params: { query?: string; notebookId?: number | null; tagId?: number | null; limit?: number; offset?: number }): Promise<ListResult>; };
  notes: {
    list(params: { notebookId?: number | null; tagId?: number | null; query?: string; limit?: number; offset?: number }): Promise<ListResult>;
    get(id: number): Promise<NoteDetail | null>;
    create(input: { notebookId: number; title?: string; body?: string; tags?: number[] }): Promise<NoteDetail>;
    update(id: number, input: { title?: string; body?: string; tags?: number[] }): Promise<NoteDetail>;
    delete(id: number): Promise<{ deleted: boolean; id: number }>;
  };
  tags: {
    list(): Promise<Tag[]>;
    create(name: string, parentId?: number | null): Promise<Tag>;
    move(id: number, parentId: number | null): Promise<Tag>;
    previewBulkRename(spec: BulkRenameSpec): Promise<BulkRenamePreview>;
    bulkRename(spec: BulkRenameSpec): Promise<BulkRenamePreview>;
  };
  attachments: { import(noteId: number): Promise<{ canceled: boolean; attachment?: { id: number; name: string; byteSize: number } }>; };
  export: {
    markdown(noteId: number): Promise<{ canceled: boolean; path?: string; bytes?: number; fileName?: string }>;
    zip(noteIds: number[]): Promise<ExportZipResult>;
  };
  settings: { get(): Promise<Settings>; save(patch: Partial<Settings>): Promise<Settings>; };
  migration: { status(): Promise<MigrationRuntime>; };
  commands: { setEnabled(states: Record<CommandId, boolean>): Promise<{ ok: boolean }>; onCommand(listener: (command: string) => void): () => void; };
}
export function api(): YantaiApi { return (window as unknown as { yantai: YantaiApi }).yantai; }

export interface Tag { id: number; name: string; parentId: number | null; path: string; depth: number; noteCount: number; }
export interface Notebook { id: number; name: string; noteCount: number; }
export interface Attachment { id: number; noteId: number; name: string; mime: string; byteSize: number; dataBase64: string | null; }
export interface NoteSummary { id: number; notebookId: number; notebookName: string; title: string; snippet: string; updatedAt: string; tags: Tag[]; }
export interface NoteDetail extends NoteSummary { body: string; createdAt: string; attachments: Attachment[]; }
export interface Settings { theme: 'light' | 'dark'; fontSize: number; }
export interface ListResult { items: NoteSummary[]; total: number; limit: number; offset: number; hasMore: boolean; }
export interface BootData { notebooks: Notebook[]; tags: Tag[]; settings: Settings; appVersion: string; schemaVersion: number; }
export interface YantaiApi {
  version: string;
  boot(): Promise<BootData>;
  notes: {
    list(params: { notebookId?: number | null; tagId?: number | null; query?: string; limit?: number; offset?: number }): Promise<ListResult>;
    get(id: number): Promise<NoteDetail | null>;
    create(input: { notebookId: number; title?: string; body?: string; tags?: number[] }): Promise<NoteDetail>;
    update(id: number, input: { title?: string; body?: string; tags?: number[] }): Promise<NoteDetail>;
    delete(id: number): Promise<{ deleted: boolean; id: number }>;
  };
  tags: { list(): Promise<Tag[]>; create(name: string): Promise<Tag>; };
  attachments: { import(noteId: number): Promise<{ canceled: boolean; attachment?: { id: number; name: string; byteSize: number } }>; };
  export: { markdown(noteId: number): Promise<{ canceled: boolean; path?: string; bytes?: number; fileName?: string }>; };
  settings: { get(): Promise<Settings>; save(patch: Partial<Settings>): Promise<Settings>; };
}
export function api(): YantaiApi { return (window as unknown as { yantai: YantaiApi }).yantai; }

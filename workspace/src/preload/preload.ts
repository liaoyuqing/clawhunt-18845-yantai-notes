import { contextBridge, ipcRenderer } from 'electron';

const CH = {
  boot: 'app:boot',
  notesList: 'notes:list',
  notesGet: 'notes:get',
  notesCreate: 'notes:create',
  notesUpdate: 'notes:update',
  notesDelete: 'notes:delete',
  tagsList: 'tags:list',
  tagsCreate: 'tags:create',
  attachmentsImport: 'attachments:import',
  exportMarkdown: 'export:markdown',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
} as const;

const api = Object.freeze({
  version: '1.0.0',
  boot: () => ipcRenderer.invoke(CH.boot),
  notes: Object.freeze({
    list: (params: unknown) => ipcRenderer.invoke(CH.notesList, params),
    get: (id: number) => ipcRenderer.invoke(CH.notesGet, id),
    create: (input: unknown) => ipcRenderer.invoke(CH.notesCreate, input),
    update: (id: number, input: unknown) => ipcRenderer.invoke(CH.notesUpdate, { id, input }),
    delete: (id: number) => ipcRenderer.invoke(CH.notesDelete, id),
  }),
  tags: Object.freeze({
    list: () => ipcRenderer.invoke(CH.tagsList),
    create: (name: string) => ipcRenderer.invoke(CH.tagsCreate, name),
  }),
  attachments: Object.freeze({
    import: (noteId: number) => ipcRenderer.invoke(CH.attachmentsImport, noteId),
  }),
  export: Object.freeze({
    markdown: (noteId: number) => ipcRenderer.invoke(CH.exportMarkdown, noteId),
  }),
  settings: Object.freeze({
    get: () => ipcRenderer.invoke(CH.settingsGet),
    save: (patch: unknown) => ipcRenderer.invoke(CH.settingsSave, patch),
  }),
});

contextBridge.exposeInMainWorld('yantai', api);

import { contextBridge, ipcRenderer } from 'electron';

const CH = {
  boot: 'app:boot', notesList: 'notes:list', notesGet: 'notes:get', notesCreate: 'notes:create',
  notesUpdate: 'notes:update', notesDelete: 'notes:delete', searchQuery: 'search:query',
  tagsList: 'tags:list', tagsCreate: 'tags:create', tagsMove: 'tags:move',
  tagsBulkPreview: 'tags:bulkPreview', tagsBulkRename: 'tags:bulkRename',
  attachmentsImport: 'attachments:import', exportMarkdown: 'export:markdown', exportZip: 'export:zip',
  settingsGet: 'settings:get', settingsSave: 'settings:save', migrationStatus: 'migration:status',
  commandsSetEnabled: 'commands:setEnabled', appCommand: 'app:command',
} as const;

type CommandListener = (command: string) => void;
const api = Object.freeze({
  version: '2.0.0',
  boot: () => ipcRenderer.invoke(CH.boot),
  search: Object.freeze({ query: (params: unknown) => ipcRenderer.invoke(CH.searchQuery, params) }),
  notes: Object.freeze({
    list: (params: unknown) => ipcRenderer.invoke(CH.notesList, params),
    get: (id: number) => ipcRenderer.invoke(CH.notesGet, id),
    create: (input: unknown) => ipcRenderer.invoke(CH.notesCreate, input),
    update: (id: number, input: unknown) => ipcRenderer.invoke(CH.notesUpdate, { id, input }),
    delete: (id: number) => ipcRenderer.invoke(CH.notesDelete, id),
  }),
  tags: Object.freeze({
    list: () => ipcRenderer.invoke(CH.tagsList),
    create: (name: string, parentId?: number | null) => ipcRenderer.invoke(CH.tagsCreate, { name, parentId }),
    move: (id: number, parentId: number | null) => ipcRenderer.invoke(CH.tagsMove, { id, parentId }),
    previewBulkRename: (spec: unknown) => ipcRenderer.invoke(CH.tagsBulkPreview, spec),
    bulkRename: (spec: unknown) => ipcRenderer.invoke(CH.tagsBulkRename, spec),
  }),
  attachments: Object.freeze({ import: (noteId: number) => ipcRenderer.invoke(CH.attachmentsImport, noteId) }),
  export: Object.freeze({
    markdown: (noteId: number) => ipcRenderer.invoke(CH.exportMarkdown, noteId),
    zip: (noteIds: number[]) => ipcRenderer.invoke(CH.exportZip, { noteIds }),
  }),
  settings: Object.freeze({ get: () => ipcRenderer.invoke(CH.settingsGet), save: (patch: unknown) => ipcRenderer.invoke(CH.settingsSave, patch) }),
  migration: Object.freeze({ status: () => ipcRenderer.invoke(CH.migrationStatus) }),
  commands: Object.freeze({
    setEnabled: (states: unknown) => ipcRenderer.invoke(CH.commandsSetEnabled, states),
    onCommand: (listener: CommandListener) => {
      const wrapped = (_event: unknown, command: string) => listener(String(command));
      ipcRenderer.on(CH.appCommand, wrapped);
      return () => { ipcRenderer.removeListener(CH.appCommand, wrapped); };
    },
  }),
});

contextBridge.exposeInMainWorld('yantai', api);

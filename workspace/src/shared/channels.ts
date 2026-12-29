export const CHANNELS = {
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

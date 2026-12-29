export type CommandId = 'new' | 'save' | 'focusSearch' | 'export' | 'toggleTags';
export interface CommandDefinition { id: CommandId; label: string; accelerator: string; }
export const COMMANDS: CommandDefinition[] = [
  { id: 'new', label: '新建笔记', accelerator: 'CommandOrControl+N' },
  { id: 'save', label: '保存', accelerator: 'CommandOrControl+S' },
  { id: 'focusSearch', label: '聚焦搜索', accelerator: 'CommandOrControl+K' },
  { id: 'export', label: '导出 ZIP…', accelerator: 'CommandOrControl+E' },
  { id: 'toggleTags', label: '切换标签面板', accelerator: 'CommandOrControl+Shift+T' },
];
export const COMMAND_IDS: CommandId[] = COMMANDS.map((c) => c.id);
export const MENU_ITEM_IDS: Record<CommandId, string> = { new: 'cmd-new', save: 'cmd-save', focusSearch: 'cmd-focusSearch', export: 'cmd-export', toggleTags: 'cmd-toggleTags' };

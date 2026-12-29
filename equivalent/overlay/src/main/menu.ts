import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { CHANNELS } from '../shared/channels';
import { COMMANDS, MENU_ITEM_IDS, type CommandId } from '../shared/commands';

function commandItem(id: CommandId, window: BrowserWindow): MenuItemConstructorOptions {
  const def = COMMANDS.find((c) => c.id === id)!;
  return {
    id: MENU_ITEM_IDS[id], label: def.label, accelerator: def.accelerator, registerAccelerator: false,
    click: () => { if (!window.isDestroyed()) window.webContents.send(CHANNELS.appCommand, id); },
  };
}

export function installApplicationMenu(window: BrowserWindow): void {
  const template: MenuItemConstructorOptions[] = [
    {
      id: 'menu-file', label: '文件', submenu: [
        commandItem('new', window), commandItem('save', window), commandItem('export', window),
        { type: 'separator' }, { label: '退出', role: 'quit' },
      ],
    },
    {
      id: 'menu-edit', label: '编辑', submenu: [
        { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
        { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' },
      ],
    },
    {
      id: 'menu-view', label: '视图', submenu: [commandItem('focusSearch', window), commandItem('toggleTags', window)],
    },
  ];
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

export function updateMenuCommandStates(states: Partial<Record<CommandId, boolean>>): void {
  const menu = Menu.getApplicationMenu(); if (!menu) return;
  for (const command of COMMANDS) {
    if (states[command.id] === undefined) continue;
    const item = menu.getMenuItemById(MENU_ITEM_IDS[command.id]);
    if (item) item.enabled = Boolean(states[command.id]);
  }
}

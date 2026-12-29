import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { openDatabase, type Db } from '../core/db';
import { NotesService } from '../core/notesService';
import { seedDatabase } from '../core/seed';
import { CHANNELS } from '../shared/channels';

if (process.env.YANTAI_DB) {
  const isolatedDb = resolve(process.env.YANTAI_DB);
  app.setPath('userData', join(dirname(isolatedDb), `.yantai-user-${basename(isolatedDb).replace(/[^a-zA-Z0-9._-]/g, '_')}`));
}

let mainWindow: BrowserWindow | null = null;
let db: Db | null = null;
let service: NotesService | null = null;

function databasePath(): string {
  return process.env.YANTAI_DB || join(app.getPath('userData'), 'yantai.sqlite');
}

function exportDir(): string { return process.env.YANTAI_EXPORT_DIR || ''; }

function stamp(): string { return new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 17); }

function safeFileName(value: string): string {
  const clean = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 60);
  return clean || 'note';
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380, height: 880, minWidth: 1020, minHeight: 660,
    backgroundColor: '#f4efe4', title: '砚台 · 离线知识库', show: false,
    webPreferences: { preload: join(__dirname, '..', 'preload', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) void mainWindow.loadURL(devUrl); else void mainWindow.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

function registerIpc(): void {
  if (!service) throw new Error('service not ready');
  const svc = service;
  ipcMain.handle(CHANNELS.boot, () => ({ notebooks: svc.listNotebooks(), tags: svc.listTags(), settings: svc.getSettings(), appVersion: app.getVersion(), schemaVersion: svc.info().schemaVersion }));
  ipcMain.handle(CHANNELS.notesList, (_event, params) => svc.listNotes(params ?? {}));
  ipcMain.handle(CHANNELS.notesGet, (_event, id) => svc.getNote(Number(id)));
  ipcMain.handle(CHANNELS.notesCreate, (_event, input) => svc.createNote(input ?? {}));
  ipcMain.handle(CHANNELS.notesUpdate, (_event, payload) => svc.updateNote(Number(payload?.id), payload?.input ?? {}));
  ipcMain.handle(CHANNELS.notesDelete, (_event, id) => svc.deleteNote(Number(id)));
  ipcMain.handle(CHANNELS.tagsList, () => svc.listTags());
  ipcMain.handle(CHANNELS.tagsCreate, (_event, name) => svc.createTag(String(name ?? '')));
  ipcMain.handle(CHANNELS.attachmentsImport, async (_event, noteId) => {
    let filePath = process.env.YANTAI_IMPORT_FILE || '';
    if (!filePath) {
      const openOptions = { title: '导入附件', properties: ['openFile' as const] };
      const picked = mainWindow ? await dialog.showOpenDialog(mainWindow, openOptions) : await dialog.showOpenDialog(openOptions);
      if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
      filePath = picked.filePaths[0];
    }
    return { canceled: false, attachment: svc.importAttachment(Number(noteId), filePath) };
  });
  ipcMain.handle(CHANNELS.exportMarkdown, async (_event, noteId) => {
    const note = svc.getNote(Number(noteId));
    if (!note) throw new Error('note not found');
    let outPath: string | undefined;
    const dir = exportDir();
    if (dir) {
      mkdirSync(dir, { recursive: true });
      outPath = join(dir, `${stamp()}-${safeFileName(note.title)}.md`);
    } else {
      const saveOptions = { title: '导出 Markdown', defaultPath: `${safeFileName(note.title)}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] };
      const picked = mainWindow ? await dialog.showSaveDialog(mainWindow, saveOptions) : await dialog.showSaveDialog(saveOptions);
      if (picked.canceled || !picked.filePath) return { canceled: true };
      outPath = picked.filePath;
    }
    const result = svc.exportSingleMarkdown(Number(noteId), outPath);
    return { canceled: false, ...result, fileName: basename(result.path) };
  });
  ipcMain.handle(CHANNELS.settingsGet, () => svc.getSettings());
  ipcMain.handle(CHANNELS.settingsSave, (_event, patch) => svc.saveSettings(patch ?? {}));
  ipcMain.handle('app:info', () => svc.info());
}

app.whenReady().then(() => {
  db = openDatabase(databasePath());
  service = new NotesService(db);
  const info = service.info();
  if (Number(info.notebooks) === 0) seedDatabase(db);
  Menu.setApplicationMenu(null);
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((error) => {
  process.stderr.write(`yantai startup failed: ${(error as Error).message}\n`);
  app.quit();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { try { db?.close(); } catch { /* ignore */ } });
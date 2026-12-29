import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { hasTable, openDatabase, schemaVersion, type Db } from '../core/db';
import { inspectMigration, migrateToV2, TARGET_SCHEMA_VERSION } from '../core/migration';
import { NotesService } from '../core/notesService';
import { seedDatabase } from '../core/seed';
import type { BulkRenameSpec } from '../core/types';
import { CHANNELS } from '../shared/channels';
import type { CommandId } from '../shared/commands';
import { installApplicationMenu, updateMenuCommandStates } from './menu';

interface MigrationRuntime {
  ok: boolean; currentVersion: number; targetVersion: number; applied: boolean;
  backupPath: string | null; pending: string[]; error: string | null; restoreHint: string | null;
}

if (process.env.YANTAI_DB) {
  const isolatedDb = resolve(process.env.YANTAI_DB);
  app.setPath('userData', join(dirname(isolatedDb), `.yantai-user-${basename(isolatedDb).replace(/[^a-zA-Z0-9._-]/g, '_')}`));
}

let mainWindow: BrowserWindow | null = null;
let db: Db | null = null;
let service: NotesService | null = null;
let migrationRuntime: MigrationRuntime = { ok: true, currentVersion: 0, targetVersion: TARGET_SCHEMA_VERSION, applied: false, backupPath: null, pending: [], error: null, restoreHint: null };

function databasePath(): string { return process.env.YANTAI_DB || join(app.getPath('userData'), 'yantai.sqlite'); }
function backupDir(): string { return process.env.YANTAI_BACKUP_DIR || join(dirname(resolve(databasePath())), 'backups'); }
function exportDir(): string { return process.env.YANTAI_EXPORT_DIR || ''; }
function stamp(): string { return new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 17); }
function safeFileName(value: string): string { const clean = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 60); return clean || 'note'; }

function migrateAtStartup(): void {
  if (!db) throw new Error('database is not open');
  const status = inspectMigration(db);
  migrationRuntime = { ok: true, currentVersion: status.currentVersion, targetVersion: status.targetVersion, applied: false, backupPath: null, pending: status.pending, error: null, restoreHint: null };
  if (status.currentVersion >= TARGET_SCHEMA_VERSION) return;
  try {
    const result = migrateToV2(db, { backupDir: backupDir() });
    migrationRuntime = { ok: true, currentVersion: result.to, targetVersion: TARGET_SCHEMA_VERSION, applied: result.applied, backupPath: result.backupPath, pending: [], error: null, restoreHint: null };
  } catch (error) {
    const err = error as Error & { code?: string; backupPath?: string };
    const match = /备份文件[： ]([^；。]+?)(?:[；。]|$)/.exec(err.message);
    migrationRuntime = {
      ok: false, currentVersion: schemaVersion(db), targetVersion: TARGET_SCHEMA_VERSION, applied: false,
      backupPath: err.backupPath ?? (match ? match[1].trim() : null), pending: inspectMigration(db).pending,
      error: err.code ? `${err.code}: ${err.message}` : err.message,
      restoreHint: '请关闭应用后使用迁移前备份恢复数据库，或修复问题后重试；备份文件不会自动删除。',
    };
  }
}

function sendCommand(command: CommandId): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.appCommand, command);
}

async function chooseMarkdownPath(note: { title: string }): Promise<string | null> {
  const dir = exportDir();
  if (dir) { mkdirSync(dir, { recursive: true }); return join(dir, `${stamp()}-${safeFileName(note.title)}.md`); }
  const options = { title: '导出 Markdown', defaultPath: `${safeFileName(note.title)}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] };
  const picked = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  return picked.canceled || !picked.filePath ? null : picked.filePath;
}

async function chooseZipPath(): Promise<string | null> {
  const dir = exportDir();
  if (dir) { mkdirSync(dir, { recursive: true }); return join(dir, `${stamp()}-yantai-export.zip`); }
  const options = { title: '导出 ZIP', defaultPath: `yantai-export-${stamp()}.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] };
  const picked = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  return picked.canceled || !picked.filePath ? null : picked.filePath;
}

function registerIpc(): void {
  if (!service) throw new Error('service not ready');
  const svc = service;
  ipcMain.handle(CHANNELS.boot, () => ({
    notebooks: svc.listNotebooks(), tags: svc.listTags(), settings: svc.getSettings(),
    appVersion: app.getVersion(), schemaVersion: schemaVersion(db!), migration: migrationRuntime,
  }));
  ipcMain.handle(CHANNELS.notesList, (_event, params) => svc.listNotes(params ?? {}));
  ipcMain.handle(CHANNELS.notesGet, (_event, id) => svc.getNote(Number(id)));
  ipcMain.handle(CHANNELS.notesCreate, (_event, input) => svc.createNote(input ?? {}));
  ipcMain.handle(CHANNELS.notesUpdate, (_event, payload) => svc.updateNote(Number(payload?.id), payload?.input ?? {}));
  ipcMain.handle(CHANNELS.notesDelete, (_event, id) => svc.deleteNote(Number(id)));
  ipcMain.handle(CHANNELS.searchQuery, (_event, params) => svc.search(params ?? {}));
  ipcMain.handle(CHANNELS.tagsList, () => svc.listTags());
  ipcMain.handle(CHANNELS.tagsCreate, (_event, payload) => svc.createTag(String(payload?.name ?? ''), payload?.parentId ?? null));
  ipcMain.handle(CHANNELS.tagsMove, (_event, payload) => svc.moveTag(Number(payload?.id), payload?.parentId === null || payload?.parentId === undefined ? null : Number(payload.parentId)));
  ipcMain.handle(CHANNELS.tagsBulkPreview, (_event, spec) => svc.previewBulkRename(spec as BulkRenameSpec));
  ipcMain.handle(CHANNELS.tagsBulkRename, (_event, spec) => svc.bulkRename(spec as BulkRenameSpec));
  ipcMain.handle(CHANNELS.attachmentsImport, async (_event, noteId) => {
    let filePath = process.env.YANTAI_IMPORT_FILE || '';
    if (!filePath) {
      const options = { title: '导入附件', properties: ['openFile' as const] };
      const picked = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
      filePath = picked.filePaths[0];
    }
    return { canceled: false, attachment: svc.importAttachment(Number(noteId), filePath) };
  });
  ipcMain.handle(CHANNELS.exportMarkdown, async (_event, noteId) => {
    const note = svc.getNote(Number(noteId)); if (!note) throw new Error('note not found');
    const outPath = await chooseMarkdownPath(note); if (!outPath) return { canceled: true };
    const result = svc.exportSingleMarkdown(Number(noteId), outPath);
    return { canceled: false, ...result, fileName: basename(result.path) };
  });
  ipcMain.handle(CHANNELS.exportZip, async (_event, payload) => {
    const noteIds = Array.isArray(payload?.noteIds) ? payload.noteIds.map(Number).filter((n: number) => Number.isFinite(n)) : [];
    if (noteIds.length === 0) throw new Error('至少选择一篇笔记');
    const outPath = await chooseZipPath(); if (!outPath) return { canceled: true };
    const result = svc.exportZip(noteIds, outPath);
    return { canceled: false, ...result, fileName: basename(result.out) };
  });
  ipcMain.handle(CHANNELS.settingsGet, () => svc.getSettings());
  ipcMain.handle(CHANNELS.settingsSave, (_event, patch) => svc.saveSettings(patch ?? {}));
  ipcMain.handle(CHANNELS.migrationStatus, () => ({ ...migrationRuntime, ...inspectMigration(db!) }));
  ipcMain.handle(CHANNELS.commandsSetEnabled, (_event, states) => {
    if (states && typeof states === 'object') updateMenuCommandStates(states as Partial<Record<CommandId, boolean>>);
    return { ok: true };
  });
  ipcMain.handle('app:info', () => svc.info());
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1420, height: 900, minWidth: 1080, minHeight: 680,
    backgroundColor: '#f4efe4', title: '砚台 · 离线知识库', show: false,
    webPreferences: { preload: join(__dirname, '..', 'preload', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  installApplicationMenu(mainWindow);
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) void mainWindow.loadURL(devUrl); else void mainWindow.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  db = openDatabase(databasePath());
  if (!hasTable(db, 'notebooks') || Number((db.prepare('SELECT COUNT(*) AS c FROM notebooks').get() as { c: number }).c) === 0) seedDatabase(db);
  migrateAtStartup();
  service = new NotesService(db);
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((error) => {
  process.stderr.write(`yantai startup failed: ${(error as Error).message}\n`);
  app.quit();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { try { db?.close(); } catch { /* ignore */ } });
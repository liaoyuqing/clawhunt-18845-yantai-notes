import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { schemaVersion, transaction, type Db } from './db';
import { createSearchSchema, rebuildSearchIndex } from './searchIndex';
import { AppError, type MigrationItem, type MigrationResult, type MigrationStatus } from './types';

export const TARGET_SCHEMA_VERSION = 2;
export const MIGRATION_ITEMS: MigrationItem[] = [
  { key: 'tags', label: '升级标签表并迁移扁平标签' },
  { key: 'attachments', label: '补充附件摘要字段' },
  { key: 'index-schema', label: '创建检索索引结构' },
  { key: 'index-data', label: '为已有笔记建立索引' },
  { key: 'version', label: '记录 schema v2 版本' },
];

function tableColumns(db: Db, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => String(r.name)));
}

function timestampForFile(date = new Date()): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`;
}

function createBackup(db: Db, backupDir: string): string {
  const dir = resolve(backupDir);
  mkdirSync(dir, { recursive: true });
  const base = `yantai-v1-backup-${timestampForFile()}`;
  let candidate = join(dir, `${base}.sqlite`);
  let suffix = 2;
  while (existsSync(candidate)) { candidate = join(dir, `${base}-${suffix}.sqlite`); suffix += 1; }
  try {
    db.exec(`VACUUM INTO '${candidate.replace(/'/g, "''")}'`);
  } catch (error) {
    throw new AppError('MIGRATION_FAILED', `无法创建迁移前备份，数据库未改动：${(error as Error).message}`);
  }
  return candidate;
}

export function inspectMigration(db: Db): MigrationStatus {
  const current = schemaVersion(db);
  const pending = current === 1 ? MIGRATION_ITEMS.map((item) => item.label) : [];
  return { currentVersion: current, targetVersion: TARGET_SCHEMA_VERSION, pending };
}

function faultPoint(stage: string, backupPath: string): void {
  const requested = process.env.YANTAI_MIGRATION_FAIL_AT;
  if (requested && requested === stage) {
    throw new AppError('MIGRATION_FAULT', `故障演练注入点 ${stage}：事务已回滚，数据库仍为 v1；备份文件：${backupPath}`);
  }
}

export function migrateToV2(db: Db, options: { backupDir: string; faultAt?: string }): MigrationResult {
  const from = schemaVersion(db);
  if (from === TARGET_SCHEMA_VERSION) return { from, to: TARGET_SCHEMA_VERSION, applied: false, backupPath: null, items: [] };
  if (from !== 1) throw new AppError('MIGRATION_FAILED', `unsupported schema version ${from}; expected v1 or v2`);
  const backupPath = createBackup(db, options.backupDir);
  const oldFaultValue = process.env.YANTAI_MIGRATION_FAIL_AT;
  if (options.faultAt !== undefined) process.env.YANTAI_MIGRATION_FAIL_AT = options.faultAt;
  try {
    transaction(db, () => {
      if (schemaVersion(db) === TARGET_SCHEMA_VERSION) return;
      db.exec('DROP INDEX IF EXISTS ux_tags_v1_name');
      const tagColumns = tableColumns(db, 'tags');
      if (!tagColumns.has('parent_id')) db.exec('ALTER TABLE tags ADD COLUMN parent_id INTEGER REFERENCES tags(id)');
      if (!tagColumns.has('path')) db.exec('ALTER TABLE tags ADD COLUMN path TEXT');
      if (!tagColumns.has('depth')) db.exec('ALTER TABLE tags ADD COLUMN depth INTEGER NOT NULL DEFAULT 0');
      db.exec("UPDATE tags SET parent_id = NULL, path = name, depth = 0 WHERE path IS NULL OR path = ''");
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_tags_path ON tags(path)');
      faultPoint('after-tags', backupPath);

      const attachmentColumns = tableColumns(db, 'attachments');
      if (!attachmentColumns.has('sha256')) {
        db.exec('ALTER TABLE attachments ADD COLUMN sha256 TEXT');
        const rows = db.prepare('SELECT id, content FROM attachments').all() as Array<{ id: number; content: Uint8Array }>;
        const update = db.prepare('UPDATE attachments SET sha256 = ? WHERE id = ?');
        for (const row of rows) update.run(createHash('sha256').update(Buffer.from(row.content)).digest('hex'), row.id);
      }
      faultPoint('after-attachments', backupPath);

      createSearchSchema(db);
      db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL, items_json TEXT NOT NULL)");
      rebuildSearchIndex(db);
      faultPoint('after-index', backupPath);

      db.prepare('INSERT OR REPLACE INTO schema_migrations(version, applied_at, items_json) VALUES (?, ?, ?)').run(2, new Date().toISOString(), JSON.stringify(MIGRATION_ITEMS));
      db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', '2') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
      faultPoint('before-commit', backupPath);
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'MIGRATION_FAULT') throw error;
    const reason = (error as Error).message;
    throw new AppError('MIGRATION_FAILED', `迁移失败，事务已回滚到 v1。恢复方式：关闭应用后用备份文件 ${backupPath} 覆盖数据库，或修复问题后重试（备份未删除）。原因：${reason}`);
  } finally {
    if (options.faultAt !== undefined) {
      if (oldFaultValue === undefined) delete process.env.YANTAI_MIGRATION_FAIL_AT; else process.env.YANTAI_MIGRATION_FAIL_AT = oldFaultValue;
    }
  }
  return { from: 1, to: TARGET_SCHEMA_VERSION, applied: true, backupPath, items: MIGRATION_ITEMS };
}

export function applyFaultEnv(db: Db, backupDir: string): MigrationResult {
  const faultAt = process.env.YANTAI_MIGRATION_FAIL_AT;
  return migrateToV2(db, { backupDir, ...(faultAt ? { faultAt } : {}) });
}
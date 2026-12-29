// Change 4 (UI): startup auto-migration banner, fresh-DB seed+migrate, failure hint with backup name.
import path from 'node:path';
import { assert, assertEqual, assertIncludes, truncate } from '../lib/common.mjs';
import { seedDb, migrateStatus, getInfo, getNote, backupFiles } from '../lib/helpers.mjs';

const BANNER = '[data-testid="migration-banner"]';

export const tests = [
  {
    id: 'ui.migrate.v1-auto-banner',
    name: '已有 v1 库启动时自动迁移并显示 data-version=2 的 migration-banner',
    category: 'ui-migration',
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      assertEqual((await getInfo(t)).schemaVersion, 1, 'precondition: v1 DB');
      await t.withApp({ env: { YANTAI_BACKUP_DIR: t.backupDir } }, async ({ page }) => {
        await page.waitForSelector(BANNER, { state: 'visible', timeout: 30000 });
        const banner = page.locator(BANNER).first();
        const version = await banner.getAttribute('data-version');
        assertEqual(String(version), '2', 'migration-banner data-version must be the actual schema version 2');
        const text = await banner.innerText();
        assert(/v2/i.test(text), `migration-banner text must contain v2, got: ${truncate(text, 200)}`);
        await t.waitFor(async () => (await getInfo(t, t.dbPath)).schemaVersion === 2, { timeout: 20000, label: 'DB auto-migrates to schema 2 on app start' });
        const backups = await t.waitFor(async () => {
          const current = backupFiles(t.backupDir);
          return current.length > 0 ? current : null;
        }, { timeout: 15000, label: 'startup migration writes a backup into YANTAI_BACKUP_DIR' });
        assertEqual((await getInfo(t)).schemaVersion, 2, 'CLI sees migrated DB');
        const backupInfo = await getInfo(t, backups[0]);
        assertEqual(backupInfo.schemaVersion, 1, 'startup backup remains a valid v1 DB');
      });
      assertEqual((await getInfo(t, t.dbPath)).schemaVersion, 2, 'migration persisted after closing app');
      assertEqual((await getNote(t, t.dbPath, 1)).title, '离线知识库设计', 'old data readable after auto-migration');
    },
  },
  {
    id: 'ui.migrate.new-db-seed',
    name: '新库启动时先按 v1 种子创建再自动迁移到 v2，并显示状态条',
    category: 'ui-migration',
    ui: true,
    async run(t) {
      await t.withApp({ env: { YANTAI_BACKUP_DIR: t.backupDir } }, async ({ page }) => {
        await page.waitForSelector(BANNER, { state: 'visible', timeout: 40000 });
        const version = await page.locator(BANNER).first().getAttribute('data-version');
        assertEqual(String(version), '2', 'new DB banner data-version');
        assert(/v2/i.test(await page.locator(BANNER).first().innerText()), 'new DB banner mentions v2');
        await t.waitFor(async () => {
          try { return (await getInfo(t, t.dbPath)).schemaVersion === 2; } catch { return false; }
        }, { timeout: 30000, label: 'fresh DB seeded and migrated' });
        const info = await getInfo(t, t.dbPath);
        assertEqual(Number(info.notes), 120, 'fresh DB seeded with 120 notes');
        assertEqual(Number(info.tags), 18, 'fresh DB seeded with 18 tags');
        assertEqual(Number(info.attachments), 30, 'fresh DB seeded with 30 attachments');
        assertEqual(Number(info.notebooks), 3, 'fresh DB seeded with 3 notebooks');
      });
      assertEqual((await getInfo(t, t.dbPath)).schemaVersion, 2, 'schema stays 2 after closing');
    },
  },
  {
    id: 'ui.migrate.failure-hint',
    name: '启动迁移失败时不丢数据，界面显示带备份文件名的恢复提示',
    category: 'ui-migration',
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await t.withApp({ env: { YANTAI_MIGRATION_FAIL_AT: 'before-commit', YANTAI_BACKUP_DIR: t.backupDir } }, async ({ page }) => {
        const backups = await t.waitFor(async () => {
          const current = backupFiles(t.backupDir);
          return current.length > 0 ? current : null;
        }, { timeout: 25000, label: 'failed startup migration still creates the backup first' });
        const basename = path.basename(backups[0]);
        const bodyText = await t.waitFor(async () => {
          const text = await page.locator('body').innerText().catch(() => '');
          return text.includes(basename) ? text : null;
        }, { timeout: 20000, label: `UI shows the backup file name ${basename}` });
        assert(/恢复|还原|restore|修复|备份/i.test(bodyText), `failure banner should include recovery guidance, got: ${truncate(bodyText, 400)}`);
        assertIncludes(bodyText, basename, 'recovery hint must include the backup filename');
        const state = await page.evaluate(() => ({ flag: window.__yantaiXss === undefined ? 'undefined' : 'set' }));
        assertEqual(state.flag, 'undefined', 'failure page must not execute note content');
        assertEqual((await getInfo(t, t.dbPath)).schemaVersion, 1, 'DB remains v1 after failed startup migration');
        const backupInfo = await getInfo(t, backups[0]);
        assertEqual(backupInfo.schemaVersion, 1, 'backup is a valid v1 database');
        const status = await migrateStatus(t, backups[0]);
        assert(status.pending.length > 0, 'backup is restorable (pending migrations present)');
      });
      assertEqual((await getInfo(t, t.dbPath)).schemaVersion, 1, 'DB stays v1 after closing the failed app');
      assertEqual(Number((await getInfo(t, t.dbPath)).notes), 120, 'no note data lost after failed startup migration');
      assertEqual((await getNote(t, t.dbPath, 1)).title, '离线知识库设计', 'old note still readable after failed startup migration');
    },
  },
];

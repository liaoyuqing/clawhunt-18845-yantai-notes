// v1 legacy behaviour in the real Electron window (must pass on the initial workspace).
import { assert, assertEqual, listItems, listTotal, truncate } from '../lib/common.mjs';
import {
  seedDb, tryMigrate, getNote, getInfo, listNotes, listTags, tagById, importAttachment,
} from '../lib/helpers.mjs';
import { ensureTagPanel, closeModal, clickConfirmIfPresent, fieldValue } from '../lib/electron.mjs';

const SEARCH = '[data-testid="search-input"]';
const NEW_BTN = '[data-testid="new-note-button"]';
const TITLE = '[data-testid="note-title"]';
const BODY = '[data-testid="note-body"]';
const SAVE = '[data-testid="save-button"]';

async function searchAndOpen(page, t, query, noteId) {
  await page.locator(SEARCH).fill(query);
  await page.locator(SEARCH).press('Enter').catch(() => {});
  const item = page.locator(`[data-testid="note-item-${noteId}"]`).first();
  await item.waitFor({ state: 'visible', timeout: 15000 });
  await item.click();
  await page.locator(TITLE).waitFor({ state: 'visible', timeout: 10000 });
  await t.waitFor(async () => (await fieldValue(page, 'note-title')) === (await getNote(t, t.dbPath, noteId)).title, { label: `note ${noteId} loaded in editor` });
}

export const tests = [
  {
    id: 'v1.ui.launch-and-title',
    name: '真实 Electron 窗口启动、固定标题与旧笔记列表',
    category: 'v1',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      await t.withApp(async ({ app, page }) => {
        const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? null);
        assertEqual(title, '砚台 · 离线知识库', 'BrowserWindow title');
        await page.locator('[data-testid="note-list"]').waitFor({ state: 'visible', timeout: 10000 });
        await page.locator('[data-testid^="note-item-"]').first().waitFor({ state: 'visible', timeout: 15000 });
        await page.locator(SEARCH).waitFor({ state: 'visible', timeout: 5000 });
      });
    },
  },
  {
    id: 'v1.ui.edit-save',
    name: 'Electron 中打开笔记、编辑正文并保存到数据库',
    category: 'v1',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const before = await getNote(t, t.dbPath, 1);
      const suffix = `UI保存校验-${Math.random().toString(36).slice(2, 8)}`;
      await t.withApp(async ({ page }) => {
        await searchAndOpen(page, t, '离线知识库设计', 1);
        assertEqual(await fieldValue(page, 'note-title'), before.title, 'editor title equals DB title');
        assertEqual(await fieldValue(page, 'note-body'), before.body, 'editor body equals DB body before edit');
        await page.locator(BODY).fill(`${before.body}\n${suffix}`);
        await page.locator(SAVE).click();
        await t.waitFor(async () => {
          const note = await getNote(t, t.dbPath, 1);
          return String(note.body).includes(suffix);
        }, { timeout: 15000, label: 'saved body persisted to DB' });
      });
      const after = await getNote(t, t.dbPath, 1);
      assert(String(after.body).includes(suffix), 'saved suffix must persist after closing the app');
    },
  },
  {
    id: 'v1.ui.create-delete',
    name: 'Electron 中新建笔记、保存、搜索并删除',
    category: 'v1',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const suffix = Math.random().toString(36).slice(2, 10);
      const title = `界面新建 ${suffix}`;
      await t.withApp(async ({ page }) => {
        await page.locator(NEW_BTN).click();
        await page.locator(TITLE).waitFor({ state: 'visible', timeout: 10000 });
        await page.locator(TITLE).fill(title);
        await page.locator(BODY).fill(`界面正文 ${suffix}`);
        await page.locator(SAVE).click();
        const created = await t.waitFor(async () => {
          const data = await listNotes(t, t.dbPath, { query: title, limit: 100 });
          return listItems(data).find((item) => item.title === title) ?? null;
        }, { timeout: 15000, label: 'created note visible in CLI listing' });
        await page.locator(SEARCH).fill(title);
        await page.locator(SEARCH).press('Enter').catch(() => {});
        const item = page.locator(`[data-testid="note-item-${created.id}"]`).first();
        await item.waitFor({ state: 'visible', timeout: 15000 });
        await item.click();
        await t.waitFor(async () => (await fieldValue(page, 'note-title')) === title, { label: 'created note loaded' });
        await page.locator('[data-testid="delete-note-button"]').click();
        await clickConfirmIfPresent(page);
        await t.waitFor(async () => {
          const result = await t.cli(['get-note', '--db', t.dbPath, '--id', String(created.id)]);
          return result.code !== 0;
        }, { timeout: 15000, label: 'deleted note rejected by get-note' });
      });
      assertEqual(Number((await getInfo(t)).notes), 120, 'note count returns to the seeded baseline after delete');
    },
  },
  {
    id: 'v1.ui.tag-filter',
    name: 'Electron 标签面板按旧标签筛选笔记',
    category: 'v1',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const tags = await listTags(t, t.dbPath);
      const expected = await listNotes(t, t.dbPath, { tag: 1, limit: 1000 });
      const expectedItems = listItems(expected);
      const expectedIds = new Set(expectedItems.map((n) => Number(n.id)));
      assert(expectedIds.size > 0, 'tag 1 must own at least one note');
      await t.withApp(async ({ page }) => {
        await ensureTagPanel(page);
        await page.locator('[data-testid="tag-filter-1"]').first().click();
        await t.waitFor(async () => {
          const ids = await page.locator('[data-testid^="note-item-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid').replace('note-item-', ''))));
          if (ids.length === 0) return false;
          return ids.every((id) => expectedIds.has(id));
        }, { timeout: 15000, label: 'filtered list only contains notes carrying tag 1' });
        const visible = await page.locator('[data-testid^="note-item-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid').replace('note-item-', ''))));
        assert(visible.length > 0, 'filtered note list must not be empty');
        assert(visible.length <= expectedItems.length, 'filtered UI must not show more notes than the tag owns');
      });
    },
  },
  {
    id: 'v1.ui.attachment-preview',
    name: 'Electron attachment-preview-<id> 预览导入的附件',
    category: 'v1',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const suffix = Math.random().toString(36).slice(2, 8);
      const name = `界面预览附件-${suffix}.txt`;
      const content = `预览附件内容-${suffix}`;
      const file = t.writeFile(name, content);
      const imported = await importAttachment(t, t.dbPath, 1, file, name);
      await t.withApp(async ({ page }) => {
        await searchAndOpen(page, t, '离线知识库设计', 1);
        const preview = page.locator(`[data-testid="attachment-preview-${imported.id}"]`).first();
        await preview.waitFor({ state: 'visible', timeout: 12000 });
        const details = await preview.evaluate((el) => {
          const attrs = [...el.attributes].map((a) => `${a.name}=${a.value}`).join(' ');
          const media = [...el.querySelectorAll('img,iframe,object,embed,a')].map((n) => n.getAttribute('src') || n.getAttribute('href') || n.getAttribute('data') || '').join(' ');
          return `${el.textContent ?? ''} ${attrs} ${media}`;
        });
        assert(details.includes(name) || details.includes(content) || /data:|blob:|https?:/i.test(details), `attachment preview should surface the attachment name/content or a media source, got: ${truncate(details, 300)}`);
      });
    },
  },
  {
    id: 'v1.ui.settings-modal',
    name: 'Electron 设置弹窗可打开、修改主题与字号并保存生效，重新打开仍持久',
    category: 'v1',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      await t.withApp(async ({ page }) => {
        await page.locator('[data-testid="settings-button"]').first().click();
        await page.locator('[data-testid="settings-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        const controls = await page.locator('[data-testid="settings-modal"] select, [data-testid="settings-modal"] input, [data-testid="settings-modal"] button').count();
        assert(controls > 0, 'settings modal should expose usable controls');
        await page.locator('[data-testid="settings-theme"]').first().selectOption('dark');
        await page.locator('[data-testid="settings-font-size"]').first().evaluate((el) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          setter.call(el, '20');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await t.waitFor(async () => String(await page.locator('[data-testid="settings-font-size"]').first().inputValue()) === '20', { timeout: 4000, label: 'range input moves to 20' });
        await page.locator('[data-testid="settings-save"]').first().click();
        await page.locator('[data-testid="settings-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
        // The saved values must survive a fresh app launch (persisted settings).
        await t.withApp(async ({ page: p2 }) => {
          await p2.locator('[data-testid="settings-button"]').first().click();
          await p2.locator('[data-testid="settings-modal"]').waitFor({ state: 'visible', timeout: 8000 });
          await t.waitFor(async () => (await p2.locator('[data-testid="settings-theme"]').first().inputValue().catch(() => '')) === 'dark', { timeout: 8000, label: 'saved theme dark persists after relaunch' });
          assertEqual(String(await p2.locator('[data-testid="settings-font-size"]').first().inputValue()), '20', 'saved fontSize persists after relaunch');
          await closeModal(p2, 'settings-modal');
          assertEqual(await p2.locator('[data-testid="settings-modal"]').isVisible().catch(() => false), false, 'settings modal must be closed');
        });
      });
    },
  },
];

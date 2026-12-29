// Change 3 (UI): export modal default selection, multi-select, cancel and YANTAI_EXPORT_DIR writes.
import fs from 'node:fs';
import path from 'node:path';
import { assert, assertEqual, truncate } from '../lib/common.mjs';
import { seedV2, createNote, getNote, zipMap, zipManifest } from '../lib/helpers.mjs';
import { fieldValue, isCheckedFlexible } from '../lib/electron.mjs';

const SEARCH = '[data-testid="search-input"]';

async function openNoteViaSearch(page, t, title, id) {
  await page.locator(SEARCH).fill(title);
  await page.locator(SEARCH).press('Enter').catch(() => {});
  const item = page.locator(`[data-testid="note-item-${id}"]`).first();
  await item.waitFor({ state: 'visible', timeout: 15000 });
  await item.click();
  await t.waitFor(async () => (await fieldValue(page, 'note-title')) === title, { label: `note ${id} loaded` });
}

function zipFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.zip'));
}

export const tests = [
  {
    id: 'ui.export.default-current-and-cancel',
    name: '导出弹窗默认勾选当前笔记，取消关闭弹窗且不写文件',
    category: 'ui-export',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      await t.withApp(async ({ page }) => {
        await openNoteViaSearch(page, t, '离线知识库设计', 1);
        await page.locator('[data-testid="export-button"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        const option1 = page.locator('[data-testid="export-option-1"]').first();
        await option1.waitFor({ state: 'visible', timeout: 8000 });
        assert(await isCheckedFlexible(page, 'export-option-1'), 'current note must be checked by default');
        const option2 = page.locator('[data-testid="export-option-2"]').first();
        if (await option2.count() > 0) {
          assertEqual(await isCheckedFlexible(page, 'export-option-2'), false, 'other notes must not be checked by default');
        }
        await page.locator('[data-testid="export-cancel"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
        assertEqual(zipFiles(t.exportDir).length, 0, 'cancelled export must not write a ZIP to YANTAI_EXPORT_DIR');
      });
    },
  },
  {
    id: 'ui.export.multiselect-zip',
    name: '导出弹窗多选后确认，直接写入 YANTAI_EXPORT_DIR 的时间戳 .zip',
    category: 'ui-export',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const token = '导出多选词';
      const n1 = await createNote(t, db, { title: `导出多选一 ${token}`, body: '多选正文一' });
      const n2 = await createNote(t, db, { title: `导出多选二 ${token}`, body: '多选正文二' });
      const n3 = await createNote(t, db, { title: `导出多选三 ${token}`, body: '多选正文三' });
      await t.withApp(async ({ page }) => {
        await openNoteViaSearch(page, t, `导出多选一 ${token}`, n1);
        await page.locator('[data-testid="export-button"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await page.locator(`[data-testid="export-option-${n1}"]`).first().waitFor({ state: 'visible', timeout: 8000 });
        assert(await isCheckedFlexible(page, `export-option-${n1}`), 'current note checked');
        assertEqual(await isCheckedFlexible(page, `export-option-${n2}`), false, 'second note initially unchecked');
        await page.locator(`[data-testid="export-option-${n2}"]`).first().click();
        await page.locator(`[data-testid="export-option-${n3}"]`).first().click();
        assert(await isCheckedFlexible(page, `export-option-${n2}`), 'second note now checked');
        assert(await isCheckedFlexible(page, `export-option-${n3}`), 'third note now checked');
        await page.locator('[data-testid="export-confirm"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'hidden', timeout: 15000 });
        const files = await t.waitFor(async () => {
          const current = zipFiles(t.exportDir);
          return current.length > 0 ? current : null;
        }, { timeout: 15000, label: 'ZIP written into YANTAI_EXPORT_DIR without a save dialog' });
        assertEqual(files.length, 1, 'exactly one ZIP written');
        assert(/\.zip$/i.test(files[0]), 'export file extension is .zip');
        assert(/^\d/.test(files[0]), `export filename must start with a timestamp, got ${files[0]}`);
        const map = zipMap(path.join(t.exportDir, files[0]));
        const manifest = zipManifest(map);
        assertEqual(manifest.notes.length, 3, 'manifest contains the three selected notes');
        assertEqual(manifest.notes.map((x) => Number(x.id)).sort((a, b) => a - b).join(','), [n1, n2, n3].sort((a, b) => a - b).join(','), 'manifest notes are exactly the checked notes');
        for (const id of [n1, n2, n3]) assert(map.has(`notes/note-${id}.md`), `notes/note-${id}.md present in ZIP`);
        const md = map.get(`notes/note-${n1}.md`).data.toString('utf8');
        assertEqual(md, `# 导出多选一 ${token}\n\n多选正文一\n`, 'exported markdown content');
      });
      assertEqual(zipFiles(t.exportDir).length, 1, 'no extra ZIP after closing the app');
    },
  },
];

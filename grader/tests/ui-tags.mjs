// Change 2 (UI): tag panel, move modal, bulk rename preview/apply and descendant filtering in Electron.
import { assert, assertEqual, truncate, listItems } from '../lib/common.mjs';
import { seedV2, createTag, createNote, listTags, tagById, listNotes } from '../lib/helpers.mjs';
import { ensureTagPanel, closeModal } from '../lib/electron.mjs';

async function selectValue(page, testId, { id, label }) {
  const sel = page.locator(`[data-testid="${testId}"]`).first();
  await sel.waitFor({ state: 'visible', timeout: 8000 });
  const tagName = await sel.evaluate((el) => el.tagName);
  if (tagName !== 'SELECT') {
    await sel.click();
    const option = page.locator('[role="option"]').filter({ hasText: label }).first();
    await option.waitFor({ state: 'visible', timeout: 5000 });
    await option.click();
    return;
  }
  const value = await sel.evaluate((el, want) => {
    const norm = (s) => String(s).replace(/\s+/g, '');
    const options = [...el.options];
    const match = options.find((o) => String(o.value) === String(want.id))
      || options.find((o) => norm(o.textContent).includes(norm(want.label)));
    return match ? match.value : null;
  }, { id, label });
  assert(value !== null, `select ${testId} has no option for id=${id} label=${label}`);
  await sel.selectOption(value);
}

async function isDisabled(locator) {
  return locator.evaluate((el) => el.disabled === true || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled'));
}

export const tests = [
  {
    id: 'ui.tags.panel-create',
    name: '标签面板钩子完整，可通过 UI 新建子标签',
    category: 'ui-tags',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const name = `界面新建标签${Math.random().toString(36).slice(2, 6)}`;
      await t.withApp(async ({ page }) => {
        await ensureTagPanel(page);
        for (const testId of ['tag-panel', 'tag-row-1', 'tag-filter-1', 'tag-checkbox-1', 'tag-new-toggle']) {
          assert(await page.locator(`[data-testid="${testId}"]`).first().isVisible().catch(() => false), `tag panel hook ${testId} must be visible`);
        }
        await page.locator('[data-testid="tag-new-toggle"]').first().click();
        await page.locator('[data-testid="tag-new-name"]').waitFor({ state: 'visible', timeout: 6000 });
        await page.locator('[data-testid="tag-new-name"]').fill(name);
        await selectValue(page, 'tag-new-parent', { id: 1, label: '技术' });
        await page.locator('[data-testid="tag-new-submit"]').click();
        const created = await t.waitFor(async () => {
          const tags = await listTags(t, db);
          return tags.find((tag) => tag.path === `技术/${name}`) ?? null;
        }, { label: 'new child tag persisted with path 技术/...' });
        await page.locator(`[data-testid="tag-row-${created.id}"]`).first().waitFor({ state: 'visible', timeout: 10000 });
        const rowText = await page.locator(`[data-testid="tag-row-${created.id}"]`).first().innerText();
        assert(rowText.includes(name), `new tag row must show its name, got: ${truncate(rowText, 200)}`);
        assert(rowText.includes('技术') || (await page.locator('[data-testid="tag-panel"]').innerText()).includes('技术'), 'new child is presented under 技术');
        assertEqual(Number(created.depth), 1, 'created child depth');
      });
    },
  },
  {
    id: 'ui.tags.move',
    name: '移动标签弹窗确认后更新父子关系与 path',
    category: 'ui-tags',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const root = await createTag(t, db, { name: '界面移动甲' });
      const child = await createTag(t, db, { name: '界面移动乙', parent: root.id });
      await t.withApp(async ({ page }) => {
        await ensureTagPanel(page);
        const moveBtn = page.locator(`[data-testid="tag-move-button-${child.id}"]`).first();
        await moveBtn.waitFor({ state: 'visible', timeout: 8000 });
        await moveBtn.click();
        await page.locator('[data-testid="tag-move-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await selectValue(page, 'tag-move-parent', { id: 1, label: '技术' });
        await page.locator('[data-testid="tag-move-confirm"]').first().click();
        await t.waitFor(async () => {
          const tags = await listTags(t, db);
          const moved = tagById(tags, child.id);
          return Number(moved.parentId) === 1 && moved.path === '技术/界面移动乙';
        }, { label: 'move-tag persisted via UI' });
        const modalHidden = await page.locator('[data-testid="tag-move-modal"]').waitFor({ state: 'hidden', timeout: 8000 }).then(() => true).catch(() => false);
        assert(modalHidden, 'move modal should close after a successful confirm');
        const row = page.locator(`[data-testid="tag-row-${child.id}"]`).first();
        await row.waitFor({ state: 'visible', timeout: 8000 });
        const text = await row.innerText();
        assert(text.includes('界面移动乙'), `moved row keeps the name, got: ${truncate(text, 200)}`);
        assert(text.includes('技术') || (await page.locator('[data-testid="tag-panel"]').innerText()).includes('技术'), 'moved tag shown under the new parent');
        const tags = await listTags(t, db);
        assertEqual(tagById(tags, root.id).parentId, null, 'original root remains a root');
      });
    },
  },
  {
    id: 'ui.tags.bulk-preview-apply',
    name: '批量重命名弹窗：预览显示受影响笔记数，无冲突时应用并刷新',
    category: 'ui-tags',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const root = await createTag(t, db, { name: '界面批量旧' });
      const child = await createTag(t, db, { name: '界面批量零件', parent: root.id });
      await createNote(t, db, { title: '界面批量样本一', body: '正文', tags: [root.id] });
      await createNote(t, db, { title: '界面批量样本二', body: '正文', tags: [child.id] });
      await t.withApp(async ({ page }) => {
        await ensureTagPanel(page);
        await page.locator(`[data-testid="tag-checkbox-${root.id}"]`).first().click();
        await page.locator(`[data-testid="tag-checkbox-${child.id}"]`).first().click();
        await page.locator('[data-testid="bulk-rename-open"]').first().click();
        await page.locator('[data-testid="bulk-rename-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        const apply = page.locator('[data-testid="bulk-apply-button"]').first();
        assert(await isDisabled(apply), 'bulk-apply-button must be disabled before preview');
        await page.locator(`[data-testid="bulk-new-${root.id}"]`).fill('界面批量新');
        await page.locator(`[data-testid="bulk-new-${child.id}"]`).fill('界面批量新子');
        await page.locator('[data-testid="bulk-preview-button"]').first().click();
        await t.waitFor(async () => {
          const text = await page.locator('[data-testid="bulk-affected"]').first().innerText().catch(() => '');
          return /(?:^|\D)2(?:\D|$)/.test(text);
        }, { timeout: 10000, label: 'bulk-affected shows 2 affected notes' });
        await t.waitFor(async () => !(await isDisabled(apply)), { timeout: 10000, label: 'bulk-apply becomes enabled after conflict-free preview' });
        const conflictText = await page.locator('[data-testid="bulk-conflicts"]').first().innerText().catch(() => '');
        assert(conflictText.trim() === '' || /无冲突|0/.test(conflictText), `conflict box should be empty for a valid preview, got: ${truncate(conflictText, 200)}`);
        await apply.click();
        await page.locator('[data-testid="bulk-rename-modal"]').waitFor({ state: 'hidden', timeout: 10000 });
        const tags = await t.waitFor(async () => {
          const current = await listTags(t, db);
          const p = tagById(current, root.id);
          const c = tagById(current, child.id);
          return p.path === '界面批量新' && c.path === '界面批量新/界面批量新子' ? current : null;
        }, { label: 'bulk rename persisted via UI' });
        assertEqual(Number(tagById(tags, child.id).parentId), Number(root.id), 'child parent id unchanged');
        await page.locator(`[data-testid="tag-row-${root.id}"]`).first().waitFor({ state: 'visible', timeout: 8000 });
        const rootText = await page.locator(`[data-testid="tag-row-${root.id}"]`).first().innerText();
        assert(rootText.includes('界面批量新'), `tag panel refreshed with new name, got: ${truncate(rootText, 200)}`);
      });
    },
  },
  {
    id: 'ui.tags.bulk-conflict-disables-apply',
    name: '批量重命名冲突时列出冲突、禁用应用按钮且不改库',
    category: 'ui-tags',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const a = await createTag(t, db, { name: '界面冲突甲' });
      const b = await createTag(t, db, { name: '界面冲突乙' });
      const before = JSON.stringify((await listTags(t, db)).map((x) => [x.id, x.name, x.path]));
      await t.withApp(async ({ page }) => {
        await ensureTagPanel(page);
        await page.locator(`[data-testid="tag-checkbox-${a.id}"]`).first().click();
        await page.locator(`[data-testid="tag-checkbox-${b.id}"]`).first().click();
        await page.locator('[data-testid="bulk-rename-open"]').first().click();
        await page.locator('[data-testid="bulk-rename-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        const apply = page.locator('[data-testid="bulk-apply-button"]').first();
        await page.locator(`[data-testid="bulk-new-${a.id}"]`).fill('界面冲突丙');
        await page.locator(`[data-testid="bulk-new-${b.id}"]`).fill('界面冲突丙');
        await page.locator('[data-testid="bulk-preview-button"]').first().click();
        await t.waitFor(async () => {
          const text = await page.locator('[data-testid="bulk-conflicts"]').first().innerText().catch(() => '');
          return /TAG_EXISTS|冲突|已存在/.test(text);
        }, { timeout: 10000, label: 'bulk-conflicts lists the duplicate-name conflict' });
        assert(await isDisabled(apply), 'bulk-apply-button must stay disabled when conflicts exist');
        assertEqual(JSON.stringify((await listTags(t, db)).map((x) => [x.id, x.name, x.path])), before, 'conflicted preview must not modify tags');
      });
    },
  },
  {
    id: 'ui.tags.filter-descendants',
    name: '标签面板筛选包含后代标签的笔记（Electron UI）',
    category: 'ui-tags',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const root = await createTag(t, db, { name: '界面筛选根' });
      const child = await createTag(t, db, { name: '界面筛选子', parent: root.id });
      const note = await createNote(t, db, { title: '界面筛选样本', body: '正文', tags: [child.id] });
      const rootIds = new Set(listItems(await listNotes(t, db, { tag: root.id, limit: 500 })).map((x) => Number(x.id)));
      const childIds = new Set(listItems(await listNotes(t, db, { tag: child.id, limit: 500 })).map((x) => Number(x.id)));
      await t.withApp(async ({ page }) => {
        await ensureTagPanel(page);
        await page.locator(`[data-testid="tag-filter-${root.id}"]`).first().click();
        await page.locator(`[data-testid="note-item-${note}"]`).first().waitFor({ state: 'visible', timeout: 12000 });
        const rootVisible = await page.locator('[data-testid^="note-item-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid').replace('note-item-', ''))));
        assert(rootVisible.every((id) => rootIds.has(id)), 'root tag filter must only show notes tagged with the root or a descendant');
        assert(rootVisible.includes(note), 'descendant-tagged note must appear under the root tag filter');
        await page.locator(`[data-testid="tag-filter-${child.id}"]`).first().click();
        await t.waitFor(async () => {
          const ids = await page.locator('[data-testid^="note-item-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid').replace('note-item-', ''))));
          return ids.includes(note) && ids.every((id) => childIds.has(id));
        }, { timeout: 12000, label: 'child tag filter shows the descendant note and only its notes' });
      });
    },
  },
];

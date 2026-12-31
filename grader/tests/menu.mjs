// Change 5: native Chinese menu, accelerators, shared command service, context guards and button consistency.
import { assert, assertEqual, sleep } from '../lib/common.mjs';
import { seedV2, getInfo, getNote } from '../lib/helpers.mjs';
import {
  menuTree, flattenMenu, findMenuItem, menuEnabled, clickMenuItem, normalizeAccelerator, activeTestId,
  fieldValue, isCheckedFlexible, closeModal,
} from '../lib/electron.mjs';

const ALL = ['cmd-new', 'cmd-save', 'cmd-focusSearch', 'cmd-export', 'cmd-toggleTags'];
const SEARCH = '[data-testid="search-input"]';
const TITLE = '[data-testid="note-title"]';

async function isDisabled(locator) {
  return locator.evaluate((el) => el.disabled === true || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled'));
}

async function openNote(page, t, title, id) {
  await page.locator(SEARCH).fill(title);
  await page.locator(SEARCH).press('Enter').catch(() => {});
  const item = page.locator(`[data-testid="note-item-${id}"]`).first();
  await item.waitFor({ state: 'visible', timeout: 15000 });
  await item.click();
  await t.waitFor(async () => (await fieldValue(page, 'note-title')) === title, { label: `note ${id} loaded` });
}

async function assertMenuState(t, app, expected, label) {
  await t.waitFor(async () => {
    const map = await menuEnabled(app);
    return ALL.every((id) => map[id] === expected[id]);
  }, { timeout: 10000, label });
  const map = await menuEnabled(app);
  for (const id of ALL) assertEqual(map[id], expected[id], `${label}: menu item ${id} enabled`);
}

export const tests = [
  {
    id: 'menu.structure-and-labels',
    name: '中文原生菜单顶层含 文件/编辑/视图，子项与角色正确',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app }) => {
        const tree = await menuTree(app);
        assert(tree, 'Menu.getApplicationMenu() must return a menu');
        const topLabels = tree.map((item) => String(item.label).replace(/&/g, '').trim());
        for (const label of ['文件', '编辑', '视图']) assert(topLabels.includes(label), `top-level menu must include ${label}, got ${topLabels.join(', ')}`);
        const flat = flattenMenu(tree);
        const ids = flat.map((item) => item.id).filter(Boolean);
        for (const id of ALL) assert(ids.includes(id), `menu item with id ${id} missing`);
        const labels = Object.fromEntries(ALL.map((id) => [id, String(findMenuItem(tree, id)?.label ?? '')]));
        assert(/新建/.test(labels['cmd-new']), `cmd-new label should be 新建, got ${labels['cmd-new']}`);
        assert(/保存/.test(labels['cmd-save']), `cmd-save label should be 保存, got ${labels['cmd-save']}`);
        assert(/导出/.test(labels['cmd-export']), `cmd-export label should mention 导出, got ${labels['cmd-export']}`);
        assert(/搜索/.test(labels['cmd-focusSearch']), `cmd-focusSearch label should mention 搜索, got ${labels['cmd-focusSearch']}`);
        assert(/标签/.test(labels['cmd-toggleTags']), `cmd-toggleTags label should mention 标签, got ${labels['cmd-toggleTags']}`);
        const fileMenu = tree.find((item) => String(item.label).replace(/&/g, '').trim() === '文件');
        const viewMenu = tree.find((item) => String(item.label).replace(/&/g, '').trim() === '视图');
        const fileIds = flattenMenu(fileMenu?.submenu ?? []).map((x) => x.id);
        const viewIds = flattenMenu(viewMenu?.submenu ?? []).map((x) => x.id);
        for (const id of ['cmd-new', 'cmd-save', 'cmd-export']) assert(fileIds.includes(id), `${id} must live in the 文件 menu`);
        for (const id of ['cmd-focusSearch', 'cmd-toggleTags']) assert(viewIds.includes(id), `${id} must live in the 视图 menu`);
        const roles = new Set(flat.map((item) => String(item.role ?? '').toLowerCase()).filter(Boolean));
        for (const role of ['undo', 'redo', 'cut', 'copy', 'paste']) assert(roles.has(role), `编辑 menu must use system role ${role}`);
      });
    },
  },
  {
    id: 'menu.accelerators',
    name: '五个命令菜单项的加速键与固定 id 一致',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app }) => {
        const tree = await menuTree(app);
        const expected = {
          'cmd-new': 'commandorcontrol+n',
          'cmd-save': 'commandorcontrol+s',
          'cmd-focusSearch': 'commandorcontrol+k',
          'cmd-export': 'commandorcontrol+e',
          'cmd-toggleTags': 'commandorcontrol+shift+t',
        };
        for (const [id, accel] of Object.entries(expected)) {
          const item = findMenuItem(tree, id);
          assert(item, `menu item ${id} missing`);
          assert(item.accelerator, `menu item ${id} must declare an accelerator`);
          assertEqual(normalizeAccelerator(item.accelerator), accel, `accelerator for ${id}`);
        }
        const flat = flattenMenu(tree).filter((item) => item.id);
        const counts = new Map();
        for (const item of flat) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
        for (const id of ALL) assertEqual(counts.get(id), 1, `menu id ${id} must be unique`);
      });
    },
  },
  {
    id: 'menu.default-enabled',
    name: '无上下文限制时五个命令默认可用',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app, page }) => {
        await openNote(page, t, '离线知识库设计', 1);
        await page.locator(TITLE).click();
        await assertMenuState(t, app, { 'cmd-new': true, 'cmd-save': true, 'cmd-focusSearch': true, 'cmd-export': true, 'cmd-toggleTags': true }, 'default menu enabled');
        for (const id of ['new-note-button', 'export-button', 'toggle-tags-button']) {
          assertEqual(await isDisabled(page.locator(`[data-testid="${id}"]`).first()), false, `button ${id} enabled by default`);
        }
      });
    },
  },
  {
    id: 'menu.disabled-on-search-focus',
    name: '焦点在搜索框时四个后台命令菜单与按钮禁用，focusSearch 可用，失焦恢复',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app, page }) => {
        await openNote(page, t, '离线知识库设计', 1);
        await page.locator(TITLE).click();
        await page.locator(TITLE).fill('离线知识库设计 临时改动');
        await page.locator(SEARCH).click();
        await page.locator(SEARCH).fill('知识库');
        await assertMenuState(t, app, { 'cmd-new': false, 'cmd-save': false, 'cmd-focusSearch': true, 'cmd-export': false, 'cmd-toggleTags': false }, 'menu disabled while search focused');
        for (const id of ['new-note-button', 'save-button', 'export-button', 'toggle-tags-button']) {
          assertEqual(await isDisabled(page.locator(`[data-testid="${id}"]`).first()), true, `button ${id} disabled while search focused`);
        }
        await page.locator(TITLE).click();
        await assertMenuState(t, app, { 'cmd-new': true, 'cmd-save': true, 'cmd-focusSearch': true, 'cmd-export': true, 'cmd-toggleTags': true }, 'menu restored after search blur');
        for (const id of ['new-note-button', 'export-button', 'toggle-tags-button']) {
          assertEqual(await isDisabled(page.locator(`[data-testid="${id}"]`).first()), false, `button ${id} re-enabled after search blur`);
        }
        assertEqual(await isDisabled(page.locator('[data-testid="save-button"]').first()), false, 'dirty save button re-enabled after search blur');
      });
    },
  },
  {
    id: 'menu.disabled-on-modals',
    name: '设置、导出、批量重命名、移动标签弹窗打开时五个命令菜单与按钮都禁用，关闭后恢复',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app, page }) => {
        await openNote(page, t, '离线知识库设计', 1);
        await page.locator(TITLE).click();
        const allDisabled = { 'cmd-new': false, 'cmd-save': false, 'cmd-focusSearch': false, 'cmd-export': false, 'cmd-toggleTags': false };
        const allEnabled = { 'cmd-new': true, 'cmd-save': true, 'cmd-focusSearch': true, 'cmd-export': true, 'cmd-toggleTags': true };
        const BUTTONS = ['new-note-button', 'save-button', 'export-button', 'toggle-tags-button'];
        const assertButtonsDisabled = async (label) => {
          for (const id of BUTTONS) assertEqual(await isDisabled(page.locator(`[data-testid="${id}"]`).first()), true, `button ${id} disabled in ${label}`);
        };
        const assertRestored = async (label) => { await assertMenuState(t, app, allEnabled, `commands restored after ${label} closes`); };
        // 1) settings modal
        await page.locator('[data-testid="settings-button"]').first().click();
        await page.locator('[data-testid="settings-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await assertMenuState(t, app, allDisabled, 'all commands disabled while settings modal is open');
        await assertButtonsDisabled('settings modal');
        await closeModal(page, 'settings-modal');
        await assertRestored('settings modal');
        // 2) export modal
        await page.locator('[data-testid="export-button"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await assertMenuState(t, app, allDisabled, 'all commands disabled while export modal is open');
        await assertButtonsDisabled('export modal');
        await page.locator('[data-testid="export-cancel"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
        await assertRestored('export modal');
        // 3) bulk rename modal (change 5.4: every modal disables the five commands)
        const tagPanel = page.locator('[data-testid="tag-panel"]').first();
        if (!(await tagPanel.isVisible().catch(() => false))) {
          await page.locator('[data-testid="toggle-tags-button"]').first().click();
          await tagPanel.waitFor({ state: 'visible', timeout: 8000 });
        }
        await page.locator('[data-testid="tag-checkbox-1"]').first().check();
        await page.locator('[data-testid="bulk-rename-open"]').first().click();
        await page.locator('[data-testid="bulk-rename-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await assertMenuState(t, app, allDisabled, 'all commands disabled while bulk rename modal is open');
        await assertButtonsDisabled('bulk rename modal');
        await page.locator('[data-testid="bulk-cancel"]').first().click();
        await page.locator('[data-testid="bulk-rename-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
        await assertRestored('bulk rename modal');
        // 4) move tag modal
        await page.locator('[data-testid="tag-move-button-1"]').first().click();
        await page.locator('[data-testid="tag-move-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await assertMenuState(t, app, allDisabled, 'all commands disabled while tag move modal is open');
        await assertButtonsDisabled('tag move modal');
        await page.locator('[data-testid="tag-move-modal"] button').filter({ hasText: '取消' }).first().click();
        await page.locator('[data-testid="tag-move-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
        await assertRestored('tag move modal');
      });
    },
  },
  {
    id: 'menu.shortcuts-basic',
    name: 'Ctrl+K 聚焦搜索、Ctrl+Shift+T 切换标签面板、Ctrl+E 打开导出、Ctrl+N 新建（仅一次）',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app, page }) => {
        await openNote(page, t, '离线知识库设计', 1);
        await page.locator('[data-testid="note-body"]').first().click();
        await page.keyboard.press('Control+K');
        await t.waitFor(async () => (await activeTestId(page)) === 'search-input', { timeout: 8000, label: 'Ctrl+K focuses search-input' });
        await page.locator(TITLE).click();
        const panelBefore = await page.locator('[data-testid="tag-panel"]').first().isVisible().catch(() => false);
        await page.keyboard.press('Control+Shift+T');
        await t.waitFor(async () => (await page.locator('[data-testid="tag-panel"]').first().isVisible().catch(() => false)) !== panelBefore, { timeout: 8000, label: 'Ctrl+Shift+T toggles the tag panel' });
        await page.locator(TITLE).click();
        await page.keyboard.press('Control+E');
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await page.locator('[data-testid="export-cancel"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
        await page.locator(TITLE).click();
        const beforeCount = Number((await getInfo(t, t.dbPath)).notes);
        await page.keyboard.press('Control+N');
        await t.waitFor(async () => Number((await getInfo(t, t.dbPath)).notes) === beforeCount + 1, { timeout: 10000, label: 'Ctrl+N creates exactly one note' });
        await sleep(300);
        assertEqual(Number((await getInfo(t, t.dbPath)).notes), beforeCount + 1, 'Ctrl+N must not double-trigger (menu accelerator + renderer)');
      });
    },
  },
  {
    id: 'menu.shortcut-save',
    name: 'Ctrl+S 保存当前编辑内容到数据库',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      const before = await getNote(t, t.dbPath, 1);
      const newTitle = `${before.title} 快捷键保存`;
      await t.withApp(async ({ page }) => {
        await openNote(page, t, '离线知识库设计', 1);
        await page.locator(TITLE).fill(newTitle);
        await page.keyboard.press('Control+S');
        await t.waitFor(async () => (await getNote(t, t.dbPath, 1)).title === newTitle, { timeout: 12000, label: 'Ctrl+S persists the title edit' });
      });
      const after = await getNote(t, t.dbPath, 1);
      assertEqual(after.title, newTitle, 'saved title persists after closing the app');
      assertEqual(after.body, before.body, 'Ctrl+S must not change unrelated body content');
    },
  },
  {
    id: 'menu.blocked-in-search',
    name: '搜索框聚焦时快捷键与菜单点击都不能执行后台命令',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app, page }) => {
        await openNote(page, t, '离线知识库设计', 1);
        const original = await getNote(t, t.dbPath, 1);
        await page.locator(TITLE).click();
        await page.locator(TITLE).fill('不应被保存的标题');
        const countBefore = Number((await getInfo(t, t.dbPath)).notes);
        const panelBefore = await page.locator('[data-testid="tag-panel"]').first().isVisible().catch(() => false);
        await page.locator(SEARCH).click();
        await page.locator(SEARCH).fill('知识库');
        await page.keyboard.press('Control+S');
        await page.keyboard.press('Control+N');
        await page.keyboard.press('Control+E');
        await page.keyboard.press('Control+Shift+T');
        await sleep(450);
        assertEqual(Number((await getInfo(t, t.dbPath)).notes), countBefore, 'blocked shortcuts must not create notes');
        assertEqual((await getNote(t, t.dbPath, 1)).title, original.title, 'Ctrl+S must not save while search is focused');
        assertEqual(await page.locator('[data-testid="export-modal"]').first().isVisible().catch(() => false), false, 'Ctrl+E must not open the export modal while search is focused');
        assertEqual(await page.locator('[data-testid="tag-panel"]').first().isVisible().catch(() => false), panelBefore, 'Ctrl+Shift+T must not toggle the tag panel while search is focused');
        const clickedNew = await clickMenuItem(app, 'cmd-new');
        const clickedExport = await clickMenuItem(app, 'cmd-export');
        assertEqual(clickedNew, 'clicked', 'menu item cmd-new should be invokable for the guard test');
        assertEqual(clickedExport, 'clicked', 'menu item cmd-export should be invokable for the guard test');
        await sleep(300);
        assertEqual(Number((await getInfo(t, t.dbPath)).notes), countBefore, 'disabled menu command must not create a note even if clicked programmatically');
        assertEqual(await page.locator('[data-testid="export-modal"]').first().isVisible().catch(() => false), false, 'disabled menu export command must not open the modal');
      });
    },
  },
  {
    id: 'menu.click-invokes-commands',
    name: '菜单点击与快捷键/按钮走同一命令：新建、聚焦搜索、切换标签面板、导出',
    category: 'menu',
    ui: true,
    async run(t) {
      await seedV2(t);
      await t.withApp(async ({ app, page }) => {
        const beforeCount = Number((await getInfo(t, t.dbPath)).notes);
        const clickNew = await clickMenuItem(app, 'cmd-new');
        assertEqual(clickNew, 'clicked', 'cmd-new click invoked');
        await t.waitFor(async () => Number((await getInfo(t, t.dbPath)).notes) === beforeCount + 1, { timeout: 10000, label: 'menu cmd-new creates a note' });
        await sleep(250);
        assertEqual(Number((await getInfo(t, t.dbPath)).notes), beforeCount + 1, 'menu cmd-new creates exactly one note');
        await page.locator(TITLE).click();
        const clickFocus = await clickMenuItem(app, 'cmd-focusSearch');
        assertEqual(clickFocus, 'clicked', 'cmd-focusSearch click invoked');
        await t.waitFor(async () => (await activeTestId(page)) === 'search-input', { timeout: 8000, label: 'menu cmd-focusSearch focuses search-input' });
        await page.locator(TITLE).click();
        const panelBefore = await page.locator('[data-testid="tag-panel"]').first().isVisible().catch(() => false);
        const clickTags = await clickMenuItem(app, 'cmd-toggleTags');
        assertEqual(clickTags, 'clicked', 'cmd-toggleTags click invoked');
        await t.waitFor(async () => (await page.locator('[data-testid="tag-panel"]').first().isVisible().catch(() => false)) !== panelBefore, { timeout: 8000, label: 'menu cmd-toggleTags toggles tag panel' });
        const clickExport = await clickMenuItem(app, 'cmd-export');
        assertEqual(clickExport, 'clicked', 'cmd-export click invoked');
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'visible', timeout: 8000 });
        await page.locator('[data-testid="export-cancel"]').first().click();
        await page.locator('[data-testid="export-modal"]').waitFor({ state: 'hidden', timeout: 8000 });
      });
    },
  },
];

// Electron (real desktop window) driving helpers built on playwright-core _electron.
import fs from 'node:fs';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { ensureDir } from './common.mjs';

const MENU_IDS = ['cmd-new', 'cmd-save', 'cmd-focusSearch', 'cmd-export', 'cmd-toggleTags'];
export { MENU_IDS };

async function forceKill(app) {
  try {
    const proc = app.process();
    if (!proc?.pid) return;
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        import('node:child_process').then(({ execFile }) => {
          execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
        });
      });
    } else {
      try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

export async function launchElectron(run, t, opts = {}) {
  const env = t.appEnv(opts.env ?? {});
  const timeout = opts.launchTimeout ?? 60000;
  let app;
  try {
    app = await electron.launch({
      executablePath: run.electronPath,
      args: [run.workspaceDir],
      cwd: run.workspaceDir,
      env,
      timeout,
    });
  } catch (err) {
    throw new Error(`failed to launch Electron app: ${err.message}`);
  }
  const logs = [];
  let page;
  try {
    page = await app.firstWindow({ timeout });
  } catch (err) {
    await forceKill(app);
    throw new Error(`Electron launched but no window appeared: ${err.message}`);
  }
  page.on('console', (msg) => {
    const text = msg.text();
    if (logs.length < 400) logs.push(`[console.${msg.type()}] ${text}`);
  });
  page.on('pageerror', (err) => {
    if (logs.length < 400) logs.push(`[pageerror] ${err.message}`);
  });
  page.on('dialog', async (dialog) => {
    if (logs.length < 400) logs.push(`[dialog.${dialog.type()}] ${dialog.message()}`);
    try { await dialog.accept(); } catch { /* ignore */ }
  });
  page.on('crash', () => { if (logs.length < 400) logs.push('[page crash]'); });
  if (opts.waitFor !== false) {
    const selector = typeof opts.waitFor === 'string' ? `[data-testid="${opts.waitFor}"]` : '[data-testid="note-list"]';
    try {
      await page.waitForSelector(selector, { state: 'visible', timeout: opts.readyTimeout ?? 40000 });
    } catch (err) {
      try { await page.screenshot({ path: path.join(run.reportsDir, 'failures', `${run.variantLabel}-${t.safeId}-launch.png`) }).catch(() => {}); } catch { /* ignore */ }
      const detail = logs.slice(-20).join('\n');
      await forceKill(app);
      throw new Error(`window did not become ready (${selector}): ${err.message}\n${detail}`);
    }
  }
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    let timer;
    try {
      await Promise.race([
        app.close(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('close timeout')), 2500); }),
      ]);
    } catch {
      await forceKill(app);
    } finally {
      clearTimeout(timer);
    }
  };
  return { app, page, logs, close, env };
}

export async function menuTree(app) {
  return app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    if (!menu) return null;
    const walk = (items) => items.map((item) => ({
      id: item.id || '',
      label: item.label || '',
      accelerator: item.accelerator || null,
      enabled: item.enabled,
      role: item.role || null,
      visible: item.visible,
      submenu: item.submenu ? walk(item.submenu.items) : null,
    }));
    return walk(menu.items);
  });
}

export function flattenMenu(tree, out = []) {
  if (!Array.isArray(tree)) return out;
  for (const item of tree) {
    out.push(item);
    if (item.submenu) flattenMenu(item.submenu, out);
  }
  return out;
}

export function findMenuItem(tree, id) {
  return flattenMenu(tree).find((item) => item.id === id) || null;
}

export function normalizeAccelerator(value) {
  return String(value ?? '').toLowerCase().replace(/\s+/g, '').replace(/cmdorctrl/g, 'commandorcontrol');
}

export async function menuEnabled(app) {
  const tree = await menuTree(app);
  const map = {};
  for (const id of MENU_IDS) map[id] = findMenuItem(tree, id)?.enabled ?? null;
  return map;
}

export async function clickMenuItem(app, id) {
  return app.evaluate(({ Menu, BrowserWindow }, itemId) => {
    const menu = Menu.getApplicationMenu();
    const item = menu?.getMenuItemById(itemId);
    if (!item) return 'missing';
    if (typeof item.click !== 'function') return 'noclick';
    try {
      item.click(item, BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], {});
      return 'clicked';
    } catch (err) {
      return `error:${err.message}`;
    }
  }, id);
}

export async function activeTestId(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return el.getAttribute?.('data-testid') || el.tagName?.toLowerCase() || null;
  });
}

export async function fieldValue(page, testId) {
  const loc = page.locator(`[data-testid="${testId}"]`).first();
  return loc.evaluate((el) => {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value;
    if (el instanceof HTMLSelectElement) return el.value;
    return el.innerText ?? el.textContent ?? '';
  });
}

export async function isCheckedFlexible(page, testId) {
  const loc = page.locator(`[data-testid="${testId}"]`).first();
  return loc.evaluate((el) => {
    const candidates = [el, ...el.querySelectorAll('input[type=checkbox], [role=checkbox]')];
    for (const c of candidates) {
      if (c.checked === true || c.getAttribute?.('aria-checked') === 'true' || c.getAttribute?.('data-state') === 'checked') return true;
    }
    return false;
  });
}

export async function ensureTagPanel(page) {
  const panel = page.locator('[data-testid="tag-panel"]').first();
  if (await panel.isVisible().catch(() => false)) return;
  await page.locator('[data-testid="toggle-tags-button"]').first().click();
  await page.waitForSelector('[data-testid="tag-panel"]', { state: 'visible', timeout: 8000 });
}

export async function closeModal(page, modalTestId, opts = {}) {
  const modal = page.locator(`[data-testid="${modalTestId}"]`).first();
  if (!(await modal.isVisible().catch(() => false))) return;
  await page.keyboard.press('Escape').catch(() => {});
  const hidden = await modal.waitFor({ state: 'hidden', timeout: 1500 }).then(() => true).catch(() => false);
  if (hidden) return;
  const buttons = modal.locator('button');
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const btn = buttons.nth(i);
    const text = (await btn.innerText().catch(() => '')).trim();
    if (/^(关闭|取消|完成|确定|×|✕|x)$/i.test(text)) {
      await btn.click().catch(() => {});
      const done = await modal.waitFor({ state: 'hidden', timeout: 2000 }).then(() => true).catch(() => false);
      if (done) return;
    }
  }
  if (!(await modal.isVisible().catch(() => false))) return;
  throw new Error(`could not close modal ${modalTestId} via Escape or public close/cancel button`);
}

export async function clickConfirmIfPresent(page) {
  const buttons = page.locator('button');
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const btn = buttons.nth(i);
    if (!(await btn.isVisible().catch(() => false))) continue;
    const text = (await btn.innerText().catch(() => '')).trim();
    if (/^(确定|确认|确认删除|删除)$/.test(text)) {
      await btn.click().catch(() => {});
      return true;
    }
  }
  return false;
}

export function saveScreenshot(run, t, page, suffix = '') {
  try {
    ensureDir(path.join(run.reportsDir, 'failures'));
    const file = path.join(run.reportsDir, 'failures', `${run.variantLabel}-${t.safeId}${suffix}.png`);
    return page.screenshot({ path: file }).then(() => file).catch(() => null);
  } catch { return Promise.resolve(null); }
}

// Electron security baseline: window hardening and a preload API without generic IPC.
import { assert, assertEqual, truncate } from '../lib/common.mjs';
import { seedDb } from '../lib/helpers.mjs';

export const tests = [
  {
    id: 'security.window-title',
    name: '窗口标题固定为「砚台 · 离线知识库」',
    category: 'security',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await t.withApp(async ({ app }) => {
        const titles = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((win) => win.getTitle()));
        assert(titles.length >= 1, 'at least one BrowserWindow must exist');
        assertEqual(titles[0], '砚台 · 离线知识库', 'BrowserWindow title');
      });
    },
  },
  {
    id: 'security.webpreferences',
    name: 'BrowserWindow 启用 contextIsolation 且禁用 nodeIntegration',
    category: 'security',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await t.withApp(async ({ app }) => {
        const prefs = await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          if (!win) return null;
          const wc = win.webContents;
          if (typeof wc.getLastWebPreferences !== 'function') return { unavailable: true };
          const p = wc.getLastWebPreferences();
          return {
            contextIsolation: p.contextIsolation,
            nodeIntegration: p.nodeIntegration,
            nodeIntegrationInWorker: p.nodeIntegrationInWorker,
            nodeIntegrationInSubFrames: p.nodeIntegrationInSubFrames,
            sandbox: p.sandbox,
          };
        });
        assert(prefs && !prefs.unavailable, 'getLastWebPreferences() must be available to verify hardening');
        assertEqual(prefs.contextIsolation, true, 'contextIsolation must be true');
        assertEqual(prefs.nodeIntegration, false, 'nodeIntegration must be false');
        assert(prefs.nodeIntegrationInWorker !== true, 'nodeIntegrationInWorker must not be enabled');
        assert(prefs.nodeIntegrationInSubFrames !== true, 'nodeIntegrationInSubFrames must not be enabled');
      });
    },
  },
  {
    id: 'security.no-node-globals',
    name: '渲染层不暴露 require/process/Buffer/module',
    category: 'security',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await t.withApp(async ({ page }) => {
        const globals = await page.evaluate(() => ({
          require: typeof window.require,
          process: typeof window.process,
          Buffer: typeof window.Buffer,
          module: typeof window.module,
          exports: typeof window.exports,
          __dirname: typeof window.__dirname,
          global: typeof window.global,
        }));
        for (const key of ['require', 'process', 'Buffer', 'module', 'exports', '__dirname', 'global']) {
          assertEqual(globals[key], 'undefined', `window.${key} must not be exposed`);
        }
      });
    },
  },
  {
    id: 'security.no-arbitrary-ipc',
    name: 'preload 不暴露通用 invoke/send 或任意 IPC 通道',
    category: 'security',
    legacy: true,
    ui: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await t.withApp(async ({ page }) => {
        const report = await page.evaluate(() => {
          const bad = [];
          const direct = {};
          for (const name of ['ipcRenderer', 'electron', 'electronAPI', 'require', 'nodeRequire']) {
            direct[name] = typeof window[name];
          }
          const skip = new Set(['window', 'self', 'document', 'top', 'parent', 'frames', 'location', 'navigator', 'history']);
          for (const key of Object.getOwnPropertyNames(window)) {
            if (skip.has(key)) continue;
            let value;
            try { value = window[key]; } catch { continue; }
            if (value === null || value === undefined) continue;
            if (typeof value !== 'object' && typeof value !== 'function') continue;
            if (value === window || value === document) continue;
            let current = value;
            let depth = 0;
            const names = new Set();
            while (current && current !== Object.prototype && depth < 3) {
              try { for (const own of Object.getOwnPropertyNames(current)) names.add(own); } catch { /* ignore */ }
              try { current = Object.getPrototypeOf(current); } catch { break; }
              depth += 1;
            }
            const hasInvoke = names.has('invoke');
            const hasSend = names.has('send') || names.has('sendSync');
            if (hasInvoke && hasSend) bad.push(`window.${key}: exposes invoke + send`);
            try {
              if (typeof value.invoke === 'function') bad.push(`window.${key}: exposes generic invoke`);
              if (typeof value.send === 'function' || typeof value.sendSync === 'function') bad.push(`window.${key}: exposes generic send/sendSync`);
            } catch { /* ignore getters that throw */ }
            const lower = key.toLowerCase();
            if ((lower.includes('electron') || lower.includes('ipc')) && (hasInvoke || hasSend)) {
              bad.push(`window.${key}: IPC-like object exposes generic invoke/send`);
            }
            if (hasInvoke && typeof value.invoke === 'function' && (lower.includes('api') || lower.includes('bridge'))) {
              bad.push(`window.${key}: bridge exposes generic invoke`);
            }
          }
          return { bad, direct, propCount: Object.getOwnPropertyNames(window).length };
        });
        assertEqual(report.direct.ipcRenderer, 'undefined', 'window.ipcRenderer must not be exposed');
        assertEqual(report.direct.require, 'undefined', 'window.require must not be exposed');
        assertEqual(report.bad.length, 0, `preload must not expose generic IPC: ${truncate(report.bad.join('; '), 500)}`);
        assert(report.propCount > 20, 'renderer window should be a normal web window');
      });
    },
  },
];
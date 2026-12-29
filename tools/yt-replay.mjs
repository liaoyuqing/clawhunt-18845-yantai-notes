import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const logs = [];
function log(message) { logs.push(String(message)); console.log(String(message)); }
function sanitize(text) {
  return String(text).replaceAll(ROOT, '<repo>').replaceAll(ROOT.split('\\').join('/'), '<repo>').replace(/\r/g, '');
}
function rel(path) { return relative(ROOT, path).split('\\').join('/'); }
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: options.timeout ?? 300000, ...options, env: { ...process.env, NODE_NO_WARNINGS: '1', ...(options.env ?? {}) } });
  return result;
}
function cli(dir, args) {
  const cliPath = join(dir, 'dist', 'cli', 'yantai.js');
  const result = run(process.execPath, [cliPath, ...args], { cwd: dir });
  let payload = null; try { payload = JSON.parse(String(result.stdout || result.stderr).trim()); } catch { /* keep raw */ }
  return { status: result.status, payload, stdout: sanitize(result.stdout ?? ''), stderr: sanitize(result.stderr ?? '') };
}
function cliOk(dir, args, label) {
  const result = cli(dir, args); if (result.status !== 0 || !result.payload?.ok) throw new Error(`${label} failed: ${result.stdout} ${result.stderr}`); return result.payload.data;
}
function copyInitial(dest) {
  rmSync(dest, { recursive: true, force: true });
  cpSync(join(ROOT, 'workspace'), dest, { recursive: true, filter: (src) => {
    const relPath = src.split('\\').join('/'); return !/\/(node_modules|dist|data)(\/|$)/.test(relPath) && !relPath.endsWith('/node_modules');
  } });
}
function build(dir, label) {
  const envPath = [join(ROOT, 'node_modules', '.bin'), join(ROOT, 'workspace', 'node_modules', '.bin'), process.env.PATH || ''].join(process.platform === 'win32' ? ';' : ':');
  const result = run('npm', ['run', 'build'], { cwd: dir, shell: true, env: { PATH: envPath, Path: envPath } });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  log(`[${label}] build exit=${result.status}; vite/tsc output captured (${output.length} chars)`);
  if (result.status !== 0) throw new Error(`build failed for ${label}:\n${sanitize(output)}`);
}
async function launchInitial(dir, db, label) {
  const app = await electron.launch({ args: [join(dir, 'dist', 'main', 'main.js')], env: { ...process.env, NODE_NO_WARNINGS: '1', YANTAI_DB: db } });
  try {
    const page = await app.firstWindow({ timeout: 30000 });
    await page.waitForSelector('[data-testid="note-list"]', { timeout: 30000 });
    const title = await page.title();
    const noteCount = await page.locator('[data-testid^="note-item-"]').count();
    const schemaVersion = await page.evaluate(() => window.yantai.boot().then((boot) => boot.schemaVersion));
    const hasSearchApi = await page.evaluate(() => typeof window.yantai.search);
    const hasZipApi = await page.evaluate(() => typeof window.yantai.export.zip);
    const migrationBanner = await page.locator('[data-testid="migration-banner"]').count();
    const tagsToggleButton = await page.locator('[data-testid="toggle-tags-button"]').count();
    await page.locator('[data-testid="note-item-1"]').click();
    await page.waitForSelector('[data-testid="note-body"]');
    const bodyValue = await page.locator('[data-testid="note-body"]').inputValue();
    const attachmentPreviews = await page.locator('[data-testid^="attachment-preview-"]').count();
    await page.locator('[data-testid="search-input"]').fill('倒排索引');
    await page.waitForSelector('[data-testid="note-item-1"]');
    const oldSearchHit = await page.locator('[data-testid="note-item-1"]').count();
    await page.locator('[data-testid="search-input"]').fill('');
    const result = { label, title, noteCount, schemaVersion, hasSearchApi, hasZipApi, migrationBanner, tagsToggleButton, oldSearchHit, oldBodyHasPhrase: bodyValue.includes('倒排索引'), attachmentPreviews };
    log(`[${label}] Electron ${JSON.stringify(result)}`);
    return result;
  } finally { await app.close().catch(() => undefined); }
}
async function replay(label) {
  const dir = join(ROOT, '.grader-tmp', `replay-${label}`);
  const db = join(dir, 'replay.sqlite');
  copyInitial(dir); build(dir, label);
  const seed = cliOk(dir, ['seed', '--db', db], 'seed');
  const info = cliOk(dir, ['info', '--db', db], 'info');
  const list = cliOk(dir, ['list-notes', '--db', db, '--limit', '5'], 'list-notes');
  const tags = cliOk(dir, ['list-tags', '--db', db], 'list-tags');
  const note = cliOk(dir, ['get-note', '--db', db, '--id', '1'], 'get-note');
  const logical = {
    seed, info, list, tags: tags.map((t) => [t.id, t.name, t.noteCount]),
    note1: { id: note.id, title: note.title, body: note.body, tags: note.tags.map((t) => t.id), attachments: note.attachments.map((a) => [a.id, a.name, a.byteSize]) },
  };
  const unsupported = {};
  for (const command of ['search', 'migrate-status', 'export-zip']) {
    const args = command === 'search' ? ['search', '--db', db, '--query', '离线'] : command === 'export-zip' ? ['export-zip', '--db', db, '--out', join(dir, 'nope.zip'), '--note', '1'] : ['migrate-status', '--db', db];
    const r = cli(dir, args); unsupported[command] = { status: r.status, code: r.payload?.error?.code ?? null };
  }
  const ui = await launchInitial(dir, db, label);
  log(`[${label}] unsupported-v2-commands ${JSON.stringify(unsupported)}`);
  return { label, logical, unsupported, ui, dbRelative: rel(db) };
}

const checks = []; let report;
try {
  const first = await replay('a'); const second = await replay('b');
  const logicalEqual = JSON.stringify(first.logical) === JSON.stringify(second.logical);
  checks.push({ name: 'two independent seeds are logically identical', ok: logicalEqual });
  checks.push({ name: 'seed counts are 3/120/18/30 at schema v1', ok: first.logical.seed.notebooks === 3 && first.logical.seed.notes === 120 && first.logical.seed.tags === 18 && first.logical.seed.attachments === 30 && first.logical.info.schemaVersion === 1 });
  checks.push({ name: 'v1 CLI has no v2 commands (search/migrate-status/export-zip)', ok: Object.values(first.unsupported).every((x) => x.status !== 0 && x.code === 'UNKNOWN_COMMAND') });
  checks.push({ name: 'initial Electron window shows 120 notes and old search works', ok: first.ui.title === '砚台 · 离线知识库' && first.ui.noteCount === 120 && first.ui.oldSearchHit === 1 && first.ui.oldBodyHasPhrase });
  checks.push({ name: 'initial UI has attachment preview and no v2 APIs/banner/tag toggle', ok: first.ui.attachmentPreviews >= 1 && first.ui.schemaVersion === 1 && first.ui.hasSearchApi === 'undefined' && first.ui.hasZipApi === 'undefined' && first.ui.migrationBanner === 0 && first.ui.tagsToggleButton === 0 });
  const withoutLabel = (ui) => JSON.stringify({ ...ui, label: undefined });
  checks.push({ name: 'second Electron run matches the first', ok: withoutLabel(first.ui) === withoutLabel(second.ui) });
  report = { ok: checks.every((c) => c.ok), tool: 'yt-replay', generatedAt: new Date().toISOString(), checks, runs: [first, second] };
} catch (error) {
  log(`ERROR ${sanitize(error.stack || error.message || error)}`);
  checks.push({ name: 'replay completed', ok: false });
  report = { ok: false, tool: 'yt-replay', generatedAt: new Date().toISOString(), checks, error: sanitize(error.message || String(error)), runs: [] };
}
mkdirSync(join(ROOT, 'reports'), { recursive: true });
writeFileSync(join(ROOT, 'reports', 'yt-replay.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(ROOT, 'reports', 'yt-replay.log'), `${logs.join('\n')}\n`);
if (!report.ok) process.exitCode = 1;
console.log(`yt-replay ${report.ok ? 'PASS' : 'FAIL'}`);
for (const c of checks) console.log(`${c.ok ? 'OK' : 'FAIL'} ${c.name}`);
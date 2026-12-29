import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, relative, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail }); if (!ok) process.exitCode = 1; }
const exists = (rel) => existsSync(join(ROOT, rel));

check('TASK.md exists', exists('TASK.md'), 'public task statement');
check('initial workspace package.json exists', exists('workspace/package.json'));
check('workspace has v1 source tree', exists('workspace/src/core/notesService.ts') && exists('workspace/src/renderer/App.tsx'));
check('reference solution overlay exists', exists('solution/overlay/src/core/notesService.ts') && exists('solution/overlay/src/renderer/App.tsx'));
check('equivalent overlay exists', exists('equivalent/overlay/src/core/searchIndex.ts'));
check('grader entry exists', exists('grader/run-grade.mjs'));
check('mutant runner exists', exists('grader/run-mutants.mjs'));
check('independent grader review exists', exists('grader/REVIEW.md'));
check('README exists', exists('README.md'));
check('provenance exists', exists('rights/PROVENANCE.md'));
check('code license exists', exists('LICENSE-CODE'));
check('content license exists', exists('LICENSE-CONTENT'));

let mutantCount = 0; const mutantProblems = [];
if (exists('mutants')) {
  for (const entry of readdirSync(join(ROOT, 'mutants'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(ROOT, 'mutants', entry.name, 'mutant.json');
    if (!existsSync(manifestPath)) { mutantProblems.push(`${entry.name}: missing mutant.json`); continue; }
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      const expected = Array.isArray(manifest.expectedFailures) && manifest.expectedFailures.length > 0 && manifest.expectedFailures.every((x) => typeof x === 'string' && x.trim());
      if (!manifest.id || !manifest.description || !expected || manifest.overlay !== 'overlay') mutantProblems.push(`${entry.name}: invalid manifest`);
      const overlayDir = join(ROOT, 'mutants', entry.name, 'overlay');
      if (!existsSync(overlayDir)) mutantProblems.push(`${entry.name}: missing overlay`); else mutantCount += 1;
    } catch (error) { mutantProblems.push(`${entry.name}: ${error.message}`); }
  }
}
check('at least 8 complete defect mutants', mutantCount >= 8 && mutantProblems.length === 0, `${mutantCount} mutants; problems: ${mutantProblems.join('; ') || 'none'}`);

const textExt = new Set(['.md', '.json', '.mjs', '.js', '.cjs', '.ts', '.tsx', '.css', '.html', '.txt', '.sql', '.yml', '.yaml', '']);
const banned = [
  { name: 'platform key prefix', re: /cph_[A-Za-z0-9]{8,}/ },
  { name: 'github token prefix', re: /gh[pousr]_[A-Za-z0-9]{8,}/ },
  { name: 'bearer literal', re: /Authorization:\s*Bearer/i },
  { name: 'windows absolute path', re: /[A-Za-z]:\\[A-Za-z0-9_.\-]+\\/ },
];
const hits = [];
const crlf = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(ROOT, full).split('\\').join('/');
    if (entry.isDirectory()) {
      if (['node_modules', '.git', '.grader-tmp', 'dist', 'reports'].includes(entry.name) || rel === 'grader/reports') continue;
      walk(full); continue;
    }
    if (entry.name === 'package-lock.json') continue;
    const ext = extname(entry.name).toLowerCase();
    if (!textExt.has(ext)) continue;
    const size = statSync(full).size; if (size > 2_000_000) continue;
    const content = readFileSync(full, 'utf8');
    if (content.includes('\r\n')) crlf.push(rel);
    for (const rule of banned) { const m = rule.re.exec(content); if (m) hits.push(`${rel}: ${rule.name}`); }
  }
}
walk(ROOT);
check('no credentials or local absolute paths in repository text', hits.length === 0, hits.slice(0, 20).join('; ') || 'clean');
check('all repository text uses LF line endings', crlf.length === 0, crlf.slice(0, 20).join('; ') || 'clean');

try {
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));
  check('package-lock locks Electron and Playwright', Boolean(lock.packages?.['node_modules/electron']?.version && lock.packages?.['node_modules/playwright-core']?.version));
} catch { check('package-lock readable', false, 'npm install has not produced package-lock.json'); }

const report = { ok: !process.exitCode, tool: 'yt-pack', generatedAt: new Date().toISOString(), counts: { mutants: mutantCount, checks: checks.length }, checks };
mkdirSync(join(ROOT, 'reports'), { recursive: true });
writeFileSync(join(ROOT, 'reports', 'yt-pack.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail }); if (!ok) process.exitCode = 1; }
const read = (rel) => existsSync(join(ROOT, rel)) ? readFileSync(join(ROOT, rel), 'utf8') : '';
const provenance = read('rights/PROVENANCE.md');
const licenseCode = read('LICENSE-CODE');
const licenseContent = read('LICENSE-CONTENT');

check('provenance document present', provenance.length > 500, 'rights/PROVENANCE.md');
check('MIT code license present', /MIT License/.test(licenseCode) && /Permission is hereby granted/.test(licenseCode));
check('CC BY 4.0 content license present', /Creative Commons Attribution 4\.0 International/.test(licenseContent) && /Section 1/.test(licenseContent));
check('provenance covers origin and AI training/rewrite permission', /AI/.test(provenance) && /(训练|training)/i.test(provenance) && /(改写|adapt|remix)/i.test(provenance), 'synthetic origin and license scope');
check('provenance declares no real personal data or credentials', /(真实|real).*(个人|personal|生产|production)/i.test(provenance) && /(凭据|credential)/i.test(provenance));
check('provenance lists runtime and build dependencies', ['Electron', 'React', 'Vite', 'TypeScript', 'Playwright', 'fflate', 'node:sqlite'].every((name) => provenance.includes(name)), 'dependency inventory');
check('seed fixture provenance recorded', /seed/i.test(provenance) && /(合成|synthetic)/i.test(provenance));
const report = { ok: !process.exitCode, tool: 'yt-rights', generatedAt: new Date().toISOString(), checks };
mkdirSync(join(ROOT, 'reports'), { recursive: true });
writeFileSync(join(ROOT, 'reports', 'yt-rights.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));

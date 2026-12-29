// Regenerate TEST-CATALOG.md from the live test registry.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTests } from './tests/index.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const by = {};
for (const t of allTests) (by[t.category] ??= []).push(t);
let s = '# Grader test catalog\n\n';
s += `Total: ${allTests.length} tests. Legacy (must pass on initial): ${allTests.filter((t) => t.legacy).length}. `;
s += `Change-related (must fail on initial, pass on reference/equivalent): ${allTests.filter((t) => !t.legacy).length}.\n\n`;
s += 'Generated from grader/tests/index.mjs; run `node grader/run-grade.mjs --list` for the live list.\n\n';
for (const [cat, ts] of Object.entries(by)) {
  s += `## ${cat} (${ts.length})\n\n`;
  for (const t of ts) {
    s += `- \`${t.id}\` — ${t.name.replace(/\n/g, ' ')}${t.ui ? ' **[Electron UI]**' : ''}${t.legacy ? ' *(legacy)*' : ''}\n`;
  }
  s += '\n';
}
fs.writeFileSync(path.join(dir, 'TEST-CATALOG.md'), s);
console.log('written', allTests.length);
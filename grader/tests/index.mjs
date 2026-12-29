// Aggregate every black-box suite in a stable order.
import { tests as v1Cli } from './v1-cli.mjs';
import { tests as v1Ui } from './v1-ui.mjs';
import { tests as search } from './search.mjs';
import { tests as uiSearch } from './ui-search.mjs';
import { tests as tags } from './tags.mjs';
import { tests as uiTags } from './ui-tags.mjs';
import { tests as exportTests } from './export.mjs';
import { tests as uiExport } from './ui-export.mjs';
import { tests as migration } from './migration.mjs';
import { tests as uiMigration } from './ui-migration.mjs';
import { tests as menu } from './menu.mjs';
import { tests as security } from './security.mjs';

export const allTests = [
  ...v1Cli,
  ...v1Ui,
  ...search,
  ...uiSearch,
  ...tags,
  ...uiTags,
  ...exportTests,
  ...uiExport,
  ...migration,
  ...uiMigration,
  ...menu,
  ...security,
];

const seen = new Set();
for (const test of allTests) {
  if (!test.id || seen.has(test.id)) throw new Error(`duplicate or missing test id: ${test.id}`);
  seen.add(test.id);
}

export function selectTests(only) {
  if (!only) return allTests;
  const patterns = only.split(',').map((s) => s.trim()).filter(Boolean);
  return allTests.filter((test) => patterns.some((pattern) => pattern.endsWith('*') ? test.id.startsWith(pattern.slice(0, -1)) : test.id === pattern));
}

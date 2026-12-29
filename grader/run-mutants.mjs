#!/usr/bin/env node
// Run every mutants/*/mutant.json against the same black-box suite and verify expected failures.
// mutant.json contract: { id, description, expectedFailures: string[], overlay: "overlay" }
// expectedFailures entries are substring-matched against failing test NAMES (and test ids).
// Usage: node grader/run-mutants.mjs [--only-mutant substr] [--min-mutants 8]
//        [--mutants-parallel 2] [--ui-concurrency 2] [--concurrency 4] [--keep-tmp]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTests } from './tests/index.mjs';
import { prepareVariant, resolveElectron, timestamp, cleanupVariant } from './lib/variant.mjs';
import { runSuite } from './lib/runner.mjs';
import { ensureDir, ensureGitignore, truncate } from './lib/common.mjs';

const graderDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(graderDir, '..');
const reportsDir = path.join(graderDir, 'reports');
const tmpRoot = path.join(repoRoot, '.grader-tmp');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    if (key === 'keep-tmp' || key === 'help') { out[key] = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) { out[key] = true; continue; }
    out[key] = value; i++;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log('Usage: node grader/run-mutants.mjs [--only-mutant substr] [--min-mutants 8] [--mutants-parallel 2] [--ui-concurrency 2] [--concurrency 4] [--keep-tmp]');
  process.exit(0);
}

for (const dir of [reportsDir, path.join(reportsDir, 'history'), path.join(reportsDir, 'failures'), tmpRoot]) {
  ensureDir(dir);
  ensureGitignore(dir);
}

const mutantsRoot = path.join(repoRoot, 'mutants');
const solutionOverlay = path.join(repoRoot, 'solution', 'overlay');
const minMutants = Number(args['min-mutants'] ?? 8);
const mutantsParallel = Math.max(1, Number(args['mutants-parallel'] ?? 2));
const uiConcurrency = Math.max(1, Number(args['ui-concurrency'] ?? 2));
const concurrency = Number(args.concurrency ?? 4);

const logLines = [];
const emit = (line) => { logLines.push(line); console.log(line); };

function listMutantDirs() {
  if (!fs.existsSync(mutantsRoot)) return [];
  return fs.readdirSync(mutantsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(mutantsRoot, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'mutant.json')))
    .sort();
}

let electronPath = null;
let fatal = null;
try { electronPath = resolveElectron(repoRoot); } catch (err) { fatal = err.message; }
if (!fs.existsSync(solutionOverlay)) fatal = `reference overlay not found: ${solutionOverlay}`;
const dirs = listMutantDirs();
if (dirs.length === 0) fatal = 'no mutants/*/mutant.json found';

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  testCount: allTests.length,
  matchingRule: 'each expectedFailures entry is a substring matched against failed test names (and test ids); every entry must hit at least one failed test',
  requiredMutants: minMutants,
  mutantsParallel: mutantsParallel,
  uiConcurrency,
  concurrency,
  fatal,
  total: 0,
  caught: 0,
  missed: 0,
  buildErrors: 0,
  runnerErrors: 0,
  tests: allTests.map((test) => ({ id: test.id, name: test.name, legacy: Boolean(test.legacy), category: test.category, ui: Boolean(test.ui) })),
  mutants: [],
};

emit(`===== mutants: ${dirs.length} found, ${allTests.length} tests each, parallel=${mutantsParallel} =====`);
if (fatal) {
  emit(`FATAL: ${fatal}`);
  fs.writeFileSync(path.join(reportsDir, 'mutants.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(reportsDir, 'mutants.log'), logLines.join('\n') + '\n');
  process.exit(1);
}

async function runMutant(mutantDir) {
  const dirName = path.basename(mutantDir);
  const record = {
    dir: dirName, id: null, description: null, overlay: null,
    expectedFailures: [], expectedMatches: [],
    status: 'invalid', failedTests: [], missedExpectedFailures: [], unexpectedFailures: [],
    passCount: 0, failCount: 0, testCount: 0, durationMs: 0, error: null,
  };
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(mutantDir, 'mutant.json'), 'utf8'));
    record.id = String(manifest.id ?? dirName);
    record.description = String(manifest.description ?? '');
    record.expectedFailures = Array.isArray(manifest.expectedFailures) ? manifest.expectedFailures.map(String) : [];
    if (args['only-mutant'] && !record.id.includes(String(args['only-mutant'])) && !dirName.includes(String(args['only-mutant']))) {
      emit(`[${record.id}] skipped (not selected)`);
      return null;
    }
    if (!record.id) throw new Error('mutant.json id is required');
    if (typeof manifest.description !== 'string' || !manifest.description.trim()) throw new Error('mutant.json description is required');
    if (record.expectedFailures.length === 0) throw new Error('expectedFailures must be a non-empty array of strings');
    if (typeof manifest.overlay !== 'string' || !manifest.overlay.trim()) throw new Error('overlay must be the relative overlay directory name (e.g. "overlay")');
    const overlayArg = manifest.overlay.trim();
    if (path.isAbsolute(overlayArg)) throw new Error('overlay must be relative to the mutant directory');
    const overlayDir = path.resolve(mutantDir, overlayArg);
    const relToMutant = path.relative(mutantDir, overlayDir);
    if (relToMutant.startsWith('..') || path.isAbsolute(relToMutant)) throw new Error('overlay must stay inside the mutant directory');
    if (!fs.existsSync(overlayDir) || !fs.statSync(overlayDir).isDirectory()) throw new Error(`overlay directory not found: ${overlayDir}`);
    record.overlay = overlayArg;
    const unknown = record.expectedFailures.filter((needle) => !allTests.some((test) => test.id.includes(needle) || test.name.includes(needle)));
    if (unknown.length) throw new Error(`expectedFailures entries match no test name/id: ${unknown.join(' | ')}`);
    emit(`--- [${record.id}] ${truncate(record.description, 180)}`);
    emit(`    overlay=${overlayArg} expected=${record.expectedFailures.join(' || ')}`);
    const started = Date.now();
    let variant;
    try {
      variant = await prepareVariant({
        repoRoot, sourceWorkspace: path.join(repoRoot, 'workspace'),
        overlays: [solutionOverlay, overlayDir], tmpRoot, label: `mutant-${dirName}`, build: true,
      });
    } catch (buildErr) {
      record.status = 'build-error';
      record.error = { message: String(buildErr.message ?? buildErr), stack: truncate(String(buildErr.stack ?? ''), 2000) };
      record.durationMs = Date.now() - started;
      emit(`    BUILD ERROR (not caught): ${truncate(String(buildErr.message), 600).replace(/\n/g, ' | ')}`);
      return record;
    }
    try {
      const run = {
        repoRoot,
        workspaceDir: variant.workspaceDir,
        cliPath: path.join(variant.workspaceDir, 'dist', 'cli', 'yantai.js'),
        electronPath,
        reportsDir,
        runRoot: path.join(variant.dir, 'cases'),
        variantLabel: `mutant-${dirName}`,
      };
      ensureDir(run.runRoot);
      const result = await runSuite({ run, tests: allTests, concurrency, uiConcurrency });
      record.testCount = result.summary.total;
      record.passCount = result.summary.pass;
      record.failCount = result.summary.fail;
      record.failedTests = result.summary.failedIds;
      const failedDetails = result.tests.filter((test) => test.status === 'fail');
      const matchedFailedIds = new Set();
      for (const needle of record.expectedFailures) {
        const hits = failedDetails.filter((test) => test.id.includes(needle) || test.name.includes(needle));
        for (const hit of hits) matchedFailedIds.add(hit.id);
        record.expectedMatches.push({ expected: needle, failedTestIds: hits.map((hit) => hit.id), hit: hits.length > 0 });
      }
      record.missedExpectedFailures = record.expectedMatches.filter((entry) => !entry.hit).map((entry) => entry.expected);
      record.unexpectedFailures = record.failedTests.filter((id) => !matchedFailedIds.has(id));
      const caught = record.missedExpectedFailures.length === 0 && record.failedTests.length > 0;
      record.status = caught ? 'caught' : 'missed';
      record.durationMs = Date.now() - started;
      emit(`    [${record.id}] ${caught ? 'CAUGHT' : 'MISSED'}: fail=${record.failCount} expectedMissed=${record.missedExpectedFailures.length}${record.unexpectedFailures.length ? ` unexpected=${record.unexpectedFailures.length}` : ''}`);
      for (const needle of record.missedExpectedFailures) emit(`      missed expected: ${needle}`);
      if (record.unexpectedFailures.length) {
        emit(`      collateral failures: ${record.unexpectedFailures.slice(0, 8).join(', ')}${record.unexpectedFailures.length > 8 ? ' …' : ''}`);
      }
      return record;
    } finally {
      if (!args['keep-tmp']) cleanupVariant(variant);
      else emit(`    kept temp copy: ${variant.dir}`);
    }
  } catch (err) {
    if (!record.id) record.id = dirName;
    record.status = 'invalid';
    record.error = { message: String(err.message ?? err), stack: truncate(String(err.stack ?? ''), 2000) };
    emit(`    [${record.id}] RUNNER ERROR (not caught): ${truncate(String(err.message ?? err), 600).replace(/\n/g, ' | ')}`);
    return record;
  }
}

const records = new Array(dirs.length).fill(null);
let nextIndex = 0;
async function worker() {
  while (true) {
    const index = nextIndex++;
    if (index >= dirs.length) return;
    records[index] = await runMutant(dirs[index]);
  }
}
await Promise.all(Array.from({ length: Math.min(mutantsParallel, dirs.length) }, () => worker()));

for (const record of records) {
  if (!record) continue;
  report.mutants.push(record);
  report.total += 1;
  if (record.status === 'caught') report.caught += 1;
  else if (record.status === 'missed') report.missed += 1;
  else if (record.status === 'build-error') report.buildErrors += 1;
  else report.runnerErrors += 1;
}

let code = 0;
if (report.total < minMutants) {
  emit(`FATAL: only ${report.total} mutant(s) executed, at least ${minMutants} are required`);
  code = 1;
}
if (report.caught !== report.total || report.buildErrors > 0 || report.runnerErrors > 0) code = 1;
if (report.total === 0) code = 1;

fs.writeFileSync(path.join(reportsDir, 'mutants.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(reportsDir, 'mutants.log'), logLines.join('\n') + '\n');
fs.writeFileSync(path.join(reportsDir, 'history', `mutants-${timestamp()}.json`), JSON.stringify(report, null, 2));

emit(`===== mutants summary: total=${report.total} caught=${report.caught} missed=${report.missed} buildErrors=${report.buildErrors} runnerErrors=${report.runnerErrors} =====`);
process.exit(code);

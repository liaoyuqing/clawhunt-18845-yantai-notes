#!/usr/bin/env node
// Independent black-box grader entry point.
// Usage: node grader/run-grade.mjs [--variant initial|reference|equivalent|all] [--workspace dir] [--overlay dir]
//        [--only id,prefix*] [--expect initial|pass|none] [--concurrency N] [--keep-tmp] [--list]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allTests, selectTests } from './tests/index.mjs';
import { prepareVariant, resolveElectron, timestamp, cleanupVariant } from './lib/variant.mjs';
import { runSuite } from './lib/runner.mjs';
import { ensureDir, ensureGitignore, truncate } from './lib/common.mjs';

const graderDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(graderDir, '..');
const reportsDir = path.join(graderDir, 'reports');
const tmpRoot = path.join(repoRoot, '.grader-tmp');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { out._.push(arg); continue; }
    const key = arg.slice(2);
    if (['list', 'keep-tmp', 'help'].includes(key)) { out[key] = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) { out[key] = true; continue; }
    out[key] = value; i++;
  }
  return out;
}

function usage() {
  console.log([
    'Usage: node grader/run-grade.mjs [options]',
    '  --variant initial|reference|equivalent|all   variant under test (default: all)',
    '  --workspace <dir>   workspace source to copy (default: ./workspace)',
    '  --overlay <dir>     explicit overlay directory (maps onto workspace; overrides variant overlay)',
    '  --only <ids>        comma separated test ids; prefix* wildcard supported',
    '  --expect initial|pass|none   expected outcome (default: initial for initial, pass otherwise)',
    '  --concurrency <N>   concurrent CLI tests (default: 6)',
    '  --ui-concurrency <N> concurrent Electron UI tests (default: 1, safest)',
    '  --keep-tmp          keep .grader-tmp copies',
    '  --list              print test ids and exit',
  ].join('\n'));
}

const args = parseArgs(process.argv.slice(2));
if (args.help) { usage(); process.exit(0); }
if (args.list) {
  for (const test of allTests) console.log(`${test.id}\t${test.legacy ? 'legacy' : 'change'}\t${test.category}\t${test.ui ? 'ui' : 'cli'}\t${test.name}`);
  console.log(`# ${allTests.length} tests`);
  process.exit(0);
}

function resolveVariantNames() {
  const variant = args.variant ?? (args.workspace ? 'initial' : 'all');
  if (variant === 'all') {
    if (args.overlay) throw new Error('--overlay cannot be combined with --variant all');
    return ['initial', 'reference', 'equivalent'];
  }
  if (!['initial', 'reference', 'equivalent'].includes(variant)) throw new Error(`unknown --variant ${variant}`);
  return [variant];
}

function defaultOverlay(variant) {
  if (variant === 'reference') return path.join(repoRoot, 'solution', 'overlay');
  if (variant === 'equivalent') return path.join(repoRoot, 'equivalent', 'overlay');
  return null;
}

const sourceWorkspace = args.workspace ? path.resolve(String(args.workspace)) : path.join(repoRoot, 'workspace');
const only = args.only ? String(args.only) : null;
const selectedTests = selectTests(only);
if (selectedTests.length === 0) { console.error('No tests selected.'); process.exit(1); }
const concurrency = Number(args.concurrency ?? 6);
const uiConcurrency = Number(args['ui-concurrency'] ?? 1);

ensureDir(reportsDir);
ensureDir(path.join(reportsDir, 'history'));
ensureDir(path.join(reportsDir, 'failures'));
ensureDir(tmpRoot);
ensureGitignore(reportsDir);
ensureGitignore(path.join(reportsDir, 'history'));
ensureGitignore(path.join(reportsDir, 'failures'));
ensureGitignore(tmpRoot);

let electronPath = null;
try { electronPath = resolveElectron(repoRoot); } catch (err) { console.error(String(err.message)); process.exit(1); }

let variants;
try { variants = resolveVariantNames(); } catch (err) { console.error(String(err.message)); process.exit(1); }

let overallCode = 0;
const allSummaries = [];

for (const variantName of variants) {
  const startedAt = new Date();
  const logLines = [];
  const emit = (line) => { logLines.push(line); console.log(line); };
  const overlay = args.overlay ? path.resolve(String(args.overlay)) : defaultOverlay(variantName);
  const overlays = overlay ? [overlay] : [];
  let report = {
    generatedAt: startedAt.toISOString(),
    variant: variantName,
    workspaceSource: path.relative(repoRoot, sourceWorkspace) || '.',
    overlays: overlays.map((p) => path.relative(repoRoot, p) || '.'),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    testIds: selectedTests.map((test) => test.id),
    infraError: null,
    expectation: null,
    expectationMet: false,
    result: null,
  };
  emit(`===== variant: ${variantName} (${selectedTests.length} tests) =====`);
  emit(`node ${process.version} | ${process.platform}-${process.arch} | electron: ${electronPath}`);
  emit(`workspace: ${sourceWorkspace} | overlays: ${overlays.join(', ') || '(none)'} | only: ${only ?? '(all)'}`);
  let variantDir = null;
  try {
    if (overlay && !fs.existsSync(overlay)) throw new Error(`overlay directory does not exist: ${overlay}`);
    if (!fs.existsSync(sourceWorkspace)) throw new Error(`workspace directory does not exist: ${sourceWorkspace}`);
    const prepared = await prepareVariant({
      repoRoot, sourceWorkspace, overlays, tmpRoot, label: variantName, build: true,
    });
    variantDir = prepared.dir;
    emit(`build ok (${prepared.buildLog[0] ?? 'npm run build'})`);
    const run = {
      repoRoot,
      workspaceDir: prepared.workspaceDir,
      cliPath: path.join(prepared.workspaceDir, 'dist', 'cli', 'yantai.js'),
      electronPath,
      reportsDir,
      runRoot: path.join(prepared.dir, 'cases'),
      variantLabel: variantName,
    };
    ensureDir(run.runRoot);
    ensureDir(path.join(reportsDir, 'failures'));
    const result = await runSuite({
      run, tests: selectedTests, concurrency, uiConcurrency,
      onTest: (test) => {
        const mark = test.status === 'pass' ? 'PASS' : 'FAIL';
        const message = test.status === 'fail' ? ` :: ${truncate(test.error?.message ?? '', 700).replace(/\n/g, ' | ')}` : '';
        emit(`[${variantName}] ${mark} ${test.id} (${test.durationMs}ms)${message}`);
        if (test.status === 'fail' && test.logs?.length) {
          for (const line of test.logs.slice(-12)) emit(`    log: ${truncate(line, 400)}`);
        }
      },
    });
    const expect = args.expect ?? (variantName === 'initial' ? 'initial' : 'pass');
    let met;
    if (expect === 'initial') met = result.summary.legacy.fail === 0 && result.summary.change.fail === result.summary.change.total;
    else if (expect === 'pass') met = result.summary.fail === 0;
    else met = true;
    report.expectation = expect;
    report.expectationMet = met;
    report.result = result;
    emit(`[${variantName}] summary: total=${result.summary.total} pass=${result.summary.pass} fail=${result.summary.fail} legacy(pass/fail)=${result.summary.legacy.pass}/${result.summary.legacy.fail} change(pass/fail)=${result.summary.change.pass}/${result.summary.change.fail}`);
    emit(`[${variantName}] expectation=${expect} met=${met}`);
    if (!met) overallCode = 1;
    allSummaries.push({ variant: variantName, expectation: expect, met, summary: result.summary });
  } catch (err) {
    report.infraError = { message: err?.message ?? String(err), stack: err?.stack ?? '' };
    emit(`[${variantName}] INFRA ERROR: ${err?.message ?? err}`);
    overallCode = 1;
  }
  const stamp = timestamp();
  const logText = logLines.join('\n') + '\n';
  try {
    fs.writeFileSync(path.join(reportsDir, `grade-${variantName}.json`), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(reportsDir, `grade-${variantName}.log`), logText);
    fs.writeFileSync(path.join(reportsDir, 'history', `grade-${variantName}-${stamp}.json`), JSON.stringify(report, null, 2));
  } catch (err) {
    console.error(`failed to write report: ${err.message}`);
    overallCode = 1;
  }
  if (variantDir && !args['keep-tmp']) cleanupVariant({ dir: variantDir });
  else if (variantDir) emit(`kept temp copy: ${variantDir}`);
}

console.log('===== overall =====');
for (const s of allSummaries) console.log(`${s.variant}: expectation=${s.expectation} met=${s.met} total=${s.summary.total} pass=${s.summary.pass} fail=${s.summary.fail}`);
if (args['keep-tmp']) console.log(`temp copies kept under ${tmpRoot}`);
process.exit(overallCode);

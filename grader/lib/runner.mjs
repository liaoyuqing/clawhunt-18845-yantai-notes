// Test runner: isolated black-box cases, pooled CLI tests, serial UI tests.
import { TestFailure, truncate } from './common.mjs';
import { createTestCtx } from './context.mjs';

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new TestFailure(`${label} timed out after ${ms}ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function runOne(run, test, onDone) {
  const ctx = createTestCtx(run, test);
  const started = Date.now();
  let status = 'pass';
  let error = null;
  try {
    const baseTimeout = test.ui ? 180000 : (test.serial ? 300000 : 120000);
    await withTimeout(Promise.resolve().then(() => test.run(ctx)), test.timeout ?? baseTimeout, test.id);
  } catch (err) {
    status = 'fail';
    error = {
      name: err?.name ?? 'Error',
      message: truncate(err?.message ?? String(err), 6000),
      stack: truncate(err?.stack ?? '', 2500),
    };
  }
  const result = {
    id: test.id,
    name: test.name,
    category: test.category ?? 'change',
    legacy: Boolean(test.legacy),
    ui: Boolean(test.ui),
    status,
    durationMs: Date.now() - started,
    ...(error ? { error } : {}),
  };
  if (result.status === 'fail' && ctx.logs.length) {
    result.logs = ctx.logs.slice(-60).map((line) => truncate(line, 2000));
  }
  await onDone(result);
  return result;
}

async function runPool(items, concurrency, worker) {
  const results = [];
  let next = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function runSuite({ run, tests, concurrency = 6, uiConcurrency = 1, onTest = null }) {
  const started = Date.now();
  const results = new Map();
  const emit = async (result) => {
    results.set(result.id, result);
    if (onTest) onTest(result);
  };
  const parallelCli = tests.filter((t) => !t.ui && !t.serial);
  const serialCli = tests.filter((t) => !t.ui && t.serial);
  const uiTests = tests.filter((t) => t.ui);
  await runPool(parallelCli, concurrency, (test) => runOne(run, test, emit));
  for (const test of serialCli) await runOne(run, test, emit);
  await runPool(uiTests, Math.max(1, uiConcurrency), (test) => runOne(run, test, emit));
  const ordered = tests.map((test) => results.get(test.id));
  const pass = ordered.filter((r) => r.status === 'pass').length;
  const fail = ordered.length - pass;
  const legacy = ordered.filter((r) => r.legacy);
  const change = ordered.filter((r) => !r.legacy);
  const byCategory = {};
  for (const r of ordered) {
    if (!byCategory[r.category]) byCategory[r.category] = { total: 0, pass: 0, fail: 0 };
    byCategory[r.category].total += 1;
    byCategory[r.category][r.status] += 1;
  }
  return {
    variant: run.variantLabel,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    summary: {
      total: ordered.length,
      pass,
      fail,
      legacy: { total: legacy.length, pass: legacy.filter((r) => r.status === 'pass').length, fail: legacy.filter((r) => r.status === 'fail').length },
      change: { total: change.length, pass: change.filter((r) => r.status === 'pass').length, fail: change.filter((r) => r.status === 'fail').length },
      byCategory,
      failedIds: ordered.filter((r) => r.status === 'fail').map((r) => r.id),
    },
    tests: ordered,
    infraError: null,
  };
}

// Per-test black-box context: isolated dirs, CLI calls, Electron app lifecycle.
import fs from 'node:fs';
import path from 'node:path';
import {
  TestFailure, assert, ensureDir, parseJsonLoose, rmrf, runProcess, truncate, sleep, snapshotDir,
} from './common.mjs';
import { launchElectron, saveScreenshot } from './electron.mjs';

export function createTestCtx(run, test) {
  const safeId = test.id.replace(/[^a-zA-Z0-9._-]/g, '_');
  const workDir = path.join(run.runRoot, 'cases', safeId);
  rmrf(workDir);
  ensureDir(workDir);
  const dbDir = path.join(workDir, 'db');
  const backupDir = path.join(workDir, 'backups');
  const exportDir = path.join(workDir, 'exports');
  const filesDir = path.join(workDir, 'files');
  for (const d of [dbDir, backupDir, exportDir, filesDir]) ensureDir(d);
  const dbPath = path.join(dbDir, 'yantai.sqlite');
  const logs = [];

  const baseEnv = () => {
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^YANTAI_/i.test(key)) delete env[key];
    env.YANTAI_DB = dbPath;
    env.YANTAI_BACKUP_DIR = backupDir;
    env.YANTAI_EXPORT_DIR = exportDir;
    env.ELECTRON_DISABLE_SECURITY_WARNINGS = '1';
    return env;
  };

  const t = {
    id: test.id,
    name: test.name,
    safeId,
    run,
    workDir,
    dbDir,
    dbPath,
    backupDir,
    exportDir,
    filesDir,
    logs,
    appEnv(extra = {}) { return { ...baseEnv(), ...extra }; },
    log(message) { logs.push(String(message)); },
    writeFile(name, content) {
      const file = path.join(filesDir, name);
      ensureDir(path.dirname(file));
      fs.writeFileSync(file, content);
      return file;
    },
    snapshotDbDir() { return snapshotDir(dbDir); },
    snapshotDir(dir = backupDir) { return snapshotDir(dir); },
    async cli(args, { env = {}, timeout = 30000 } = {}) {
      const result = await runProcess(process.execPath, [run.cliPath, ...args], {
        cwd: run.workspaceDir,
        env: { ...baseEnv(), ...env },
        timeout,
      });
      return result;
    },
    async ok(args, opts = {}) {
      const result = await t.cli(args, opts);
      const json = parseJsonLoose(result.stdout);
      if (result.code !== 0 || !json || json.ok !== true) {
        throw new TestFailure(`CLI ${args.join(' ')} failed (exit ${result.code}, timedOut=${result.timedOut})\nstdout: ${truncate(result.stdout, 800)}\nstderr: ${truncate(result.stderr, 800)}`);
      }
      return json.data;
    },
    async err(args, opts = {}) {
      const result = await t.cli(args, opts);
      const strict = opts.strictStderr !== false;
      const parsedStderr = parseJsonLoose(result.stderr);
      const parsedStdout = parseJsonLoose(result.stdout);
      const json = strict ? (parsedStderr ?? parsedStdout) : (parsedStderr ?? parsedStdout);
      if (result.code === 0) {
        throw new TestFailure(`expected CLI to fail but exit code was 0 for ${args.join(' ')}: ${truncate(result.stdout, 500)}`);
      }
      if (!json || json.ok !== false || !json.error || typeof json.error.code !== 'string' || !json.error.code) {
        throw new TestFailure(`failure output is not the JSON error contract (stderr): ${truncate(result.stderr, 800)} / stdout: ${truncate(result.stdout, 500)}`);
      }
      if (opts.expectStderrJson && !parsedStderr) {
        throw new TestFailure(`failure JSON must be written to stderr, got: ${truncate(result.stderr, 500)}`);
      }
      return { ...json, exitCode: result.code, stdout: result.stdout, stderr: result.stderr };
    },
    async launch(opts = {}) {
      return launchElectron(run, t, opts);
    },
    async withApp(opts, fn) {
      if (typeof opts === 'function') { fn = opts; opts = {}; }
      const handle = await t.launch(opts);
      let failure = null;
      try {
        await fn(handle);
      } catch (err) {
        failure = err;
        await saveScreenshot(run, t, handle.page, '');
      }
      try { await handle.close(); } catch { /* ignore */ }
      if (failure) {
        const tail = handle.logs.slice(-60);
        if (tail.length) {
          failure.appLogs = tail;
          failure.message = `${failure.message}\n--- app console tail ---\n${tail.join('\n')}`;
        }
        throw failure;
      }
    },
    async waitFor(fn, { timeout = 12000, interval = 200, label = 'condition' } = {}) {
      const started = Date.now();
      let lastError = null;
      while (Date.now() - started < timeout) {
        try {
          const value = await fn();
          if (value) return value;
          lastError = null;
        } catch (err) {
          lastError = err;
        }
        await sleep(interval);
      }
      throw new TestFailure(`${label} not satisfied within ${timeout}ms${lastError ? ` (last error: ${lastError.message})` : ''}`);
    },
  };
  return t;
}

export function tailLogs(t, count = 80) {
  return t.logs.slice(-count).join('\n');
}

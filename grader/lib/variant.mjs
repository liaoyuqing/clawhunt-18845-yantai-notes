// Build isolated variant copies (initial / reference / equivalent / mutants).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { applyOverlay, copyDir, ensureDir, rmrf, runProcess, truncate } from './common.mjs';

function tryResolveElectron(baseDir) {
  try {
    const requireFrom = createRequire(path.join(baseDir, 'package.json'));
    const resolved = requireFrom('electron');
    if (typeof resolved === 'string' && fs.existsSync(resolved)) return resolved;
  } catch { /* not installed there */ }
  return null;
}

export function resolveElectron(repoRoot) {
  const found = tryResolveElectron(repoRoot) || tryResolveElectron(path.join(repoRoot, 'workspace'));
  if (found) return found;
  const candidates = [
    path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe'),
    path.join(repoRoot, 'workspace', 'node_modules', 'electron', 'dist', 'electron.exe'),
    path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron'),
  ];
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  throw new Error('Electron executable not found. Run npm install at the repository root first.');
}

export function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export async function prepareVariant({ repoRoot, sourceWorkspace, overlays = [], tmpRoot, label, build = true }) {
  ensureDir(tmpRoot);
  const dir = path.join(tmpRoot, `${label}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);
  const workspaceDir = path.join(dir, 'workspace');
  copyDir(sourceWorkspace, workspaceDir);
  for (const overlay of overlays) {
    if (!fs.existsSync(overlay)) throw new Error(`overlay directory not found: ${overlay}`);
    applyOverlay(overlay, workspaceDir);
  }
  const log = [];
  if (build) {
    const rootNodeModules = path.join(repoRoot, 'node_modules');
    if (fs.existsSync(rootNodeModules)) {
      fs.symlinkSync(rootNodeModules, path.join(dir, 'node_modules'), 'junction');
    }
    const wsNodeModules = path.join(sourceWorkspace, 'node_modules');
    if (fs.existsSync(wsNodeModules) && !fs.existsSync(path.join(workspaceDir, 'node_modules'))) {
      fs.symlinkSync(wsNodeModules, path.join(workspaceDir, 'node_modules'), 'junction');
    }
    const binDir = path.join(dir, 'node_modules', '.bin');
    const env = {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    };
    const result = await runProcess('npm', ['run', 'build'], {
      cwd: workspaceDir,
      env,
      timeout: 240000,
      shell: process.platform === 'win32',
    });
    log.push(`$ npm run build (exit ${result.code}, ${result.ms}ms)`);
    if (result.stdout) log.push(result.stdout.trim());
    if (result.stderr) log.push(result.stderr.trim());
    if (result.code !== 0) {
      const detail = truncate(log.join('\n'), 4000);
      const error = new Error(`build failed for ${label} (exit ${result.code})\n${detail}`);
      error.buildOutput = log;
      throw error;
    }
    if (!fs.existsSync(path.join(workspaceDir, 'dist', 'cli', 'yantai.js'))) {
      throw new Error(`build finished but dist/cli/yantai.js is missing for ${label}`);
    }
  }
  return { dir, workspaceDir, label, buildLog: log };
}

export function cleanupVariant(variant) {
  if (variant?.dir) rmrf(variant.dir);
}

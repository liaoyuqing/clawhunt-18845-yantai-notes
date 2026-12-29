// Shared low-level helpers for the independent black-box grader.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';

export class TestFailure extends Error {
  constructor(message) { super(message); this.name = 'TestFailure'; }
}

export function assert(cond, msg) {
  if (!cond) throw new TestFailure(msg);
}

export function assertEqual(actual, expected, msg) {
  if (!Object.is(actual, expected)) {
    throw new TestFailure(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export function assertDeepEqual(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new TestFailure(`${msg}: expected ${b}, got ${a}`);
}

export function assertIncludes(haystack, needle, msg) {
  const ok = typeof haystack === 'string' && haystack.includes(needle);
  if (!ok) {
    throw new TestFailure(`${msg}: expected text to include ${JSON.stringify(needle)}, got ${JSON.stringify(String(haystack).slice(0, 500))}`);
  }
}

export function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

export function truncate(text, n = 1500) {
  const s = String(text ?? '');
  return s.length > n ? s.slice(0, n) + '…' : s;
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

export function ensureGitignore(dir) {
  ensureDir(dir);
  const file = path.join(dir, '.gitignore');
  if (!fs.existsSync(file)) fs.writeFileSync(file, '*\n!.gitignore\n');
}

export function rmrf(target) { fs.rmSync(target, { recursive: true, force: true }); }

export function copyDir(src, dst) {
  fs.cpSync(src, dst, {
    recursive: true,
    force: true,
    filter(source) {
      const rel = path.relative(src, source);
      if (!rel) return true;
      const segments = rel.split(path.sep);
      if (segments.includes('node_modules')) return false;
      if (segments[0] === '.git') return false;
      if (segments[0] === '.grader-tmp') return false;
      return true;
    },
  });
}

export function applyOverlay(overlayRoot, targetRoot) {
  // Merge file-by-file. On Windows, Node 22's recursive fs.cpSync into an existing
  // directory tree can crash the process, so directory overlays are merged manually.
  const walk = (relDir) => {
    const srcDir = path.join(overlayRoot, relDir);
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const rel = path.join(relDir, entry.name);
      const src = path.join(overlayRoot, rel);
      const dst = path.join(targetRoot, rel);
      if (entry.isDirectory()) {
        fs.mkdirSync(dst, { recursive: true });
        walk(rel);
      } else {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }
  };
  walk('');
}

export function runProcess(file, args, { cwd, env, timeout = 30000, shell = false } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    execFile(file, args, {
      cwd,
      env,
      timeout,
      shell,
      maxBuffer: 128 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        signal: err?.signal ?? null,
        timedOut: Boolean(err?.killed),
        ms: Date.now() - started,
        stdout: stdout ?? '',
        stderr: stderr ?? '',
      });
    });
  });
}

export function parseJsonLoose(text) {
  if (!text) return null;
  const trimmed = String(text).trim();
  if (!trimmed) return null;
  try { return JSON.parse(trimmed); } catch { /* fall through */ }
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') || lines[i].startsWith('[')) {
      try { return JSON.parse(lines[i]); } catch { /* continue */ }
    }
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(trimmed.slice(first, last + 1)); } catch { /* continue */ }
  }
  return null;
}

export function listItems(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  throw new Error('list response does not contain an items array: ' + truncate(JSON.stringify(data), 300));
}

export function listTotal(data, fallback) {
  if (data && typeof data.total === 'number') return data.total;
  return fallback;
}

export function snapshotDir(dir) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    out[name] = st.isFile() ? sha256Hex(fs.readFileSync(full)) : 'dir';
  }
  return out;
}

// Minimal ZIP reader (stored + deflate) using only Node built-ins.
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  let eocd = -1;
  const minPos = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minPos; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP end-of-central-directory record not found');
  const count = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) throw new Error('bad ZIP central directory entry');
    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const uncompSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    const name = buffer.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('bad ZIP local header for ' + name);
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = zlib.inflateRawSync(compressed);
    else throw new Error(`unsupported ZIP compression method ${method} for ${name}`);
    entries.set(name, { data, method, flags, uncompSize, compSize });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export function readZipFile(file) {
  return readZip(fs.readFileSync(file));
}

export function looseNameMatches(value, expected) {
  const norm = (s) => String(s).toLowerCase().replace(/[-_\s]/g, '');
  return norm(value) === norm(expected);
}

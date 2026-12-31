import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSchemaV1, openDatabase, transaction, type Db } from './db';

export interface SeedOptions { noteCount?: number; tagCount?: number; attachmentCount?: number; seed?: number; custom?: boolean; }
export interface SeedSummary { notebooks: number; notes: number; tags: number; attachments: number; schemaVersion: number; seed: number; }

const NOTEBOOKS = ['工作台', '研究札记', '生活手账'];
const TAGS = ['技术', '前端', '后端', '数据库', '设计', '产品', '阅读', '写作', '灵感', '项目', '会议', '计划', '复盘', '学习', '工具', '生活', '旅行', '健康'];
const SUBJECTS = ['本地索引', '渲染进程', '数据库迁移', '附件归档', '标签体系', '快捷键', '导出格式', '测试复盘', '离线阅读', '界面细节', '版本控制', '输入体验'];
const ASPECTS = ['设计', '草稿', '问题清单', '实验记录', '复盘', '灵感', '检查表', '访谈笔记', '周计划', '实现笔记'];
const ATTACHMENT_MIME: Record<string, string> = { '.svg': 'image/svg+xml', '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.csv': 'text/csv' };

const CUSTOM_NOTES: Array<{ title: string; body: string; tags: number[] }> = [
  { title: '离线知识库设计', body: '用倒排索引提升检索速度，知识库内容完全离线，Markdown 原文保持不变。\n\n设计原则：先保证数据不丢，再追求界面顺手。', tags: [1, 4] },
  { title: 'Electron 菜单草稿', body: '原生菜单与快捷键共用命令服务，导出与检索都可从菜单触发。\n\n窗口只通过受控 IPC 访问本地数据。', tags: [2, 15] },
  { title: '迁移演练记录', body: '数据库迁移需要备份与回滚，旧笔记与附件引用不能改变。\n\n演练时先复制旧库，再在单个事务里升级。', tags: [4, 13] },
  { title: '高亮与转义', body: 'Markdown 原文必须保持不变，标签页显示转义后的文本。\n\n安全样例：<script>window.__yantaiXss=1</script> 应当作为普通文字显示。', tags: [2, 8] },
  { title: '标签整理计划', body: '把扁平标签整理成父子层级，批量重命名前先预览受影响笔记数。\n\n现有标签默认留在根级。', tags: [6, 10] },
  { title: '周末读书清单', body: '读完《离线优先》后记录三条摘录，整理到阅读标签。\n\n摘录只保存在本机，不连接任何账户。', tags: [7, 16] }
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoAt(index: number): string {
  return new Date(Date.UTC(2026, 11, 1, 8, 0, 0) + index * 60000).toISOString();
}

function attachmentName(index: number): string {
  const second = ['架构草图 (初稿)', '接口说明', '排期表', '访谈摘录', '检查清单'][(index - 1) % 5];
  const ext = ['.svg', '.md', '.txt', '.json', '.csv'][(index - 1) % 5];
  return `${String(index).padStart(2, '0')}-${second}${ext}`;
}

function attachmentBytes(index: number, ext: string): Buffer {
  if (ext === '.svg') return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#f5efe2"/><text x="16" y="64" font-size="18" fill="#3d352a">yantai sample ${index}</text></svg>`, 'utf8');
  if (ext === '.json') return Buffer.from(JSON.stringify({ sample: index, kind: 'outline', steps: ['backup', 'migrate', 'verify'] }, null, 2), 'utf8');
  if (ext === '.csv') return Buffer.from(`item,value\nnotes,${index * 10}\nattachments,${index}\n`, 'utf8');
  return Buffer.from(`# 合成附件 ${index}\n\n这是为离线知识库题包生成的样例内容，可自由改写。\n`, 'utf8');
}

function perfBody(index: number, tagCount: number): string {
  const a = (index - 1) % tagCount;
  const t1 = TAGS[a]; const t2 = TAGS[(a + 1) % tagCount]; const t3 = TAGS[(a + 2) % tagCount];
  const lines = [
    `本条目记录第${index}次离线知识库的${t1}与${t2}实践：先用倒排索引建立检索结构，再核对标题标签和正文的权重，确保查询结果可以重复验证。`,
    `归档过程中保留 Markdown 原文，附件引用写成相对链接，迁移前完成备份并在单个事务里升级结构，遇到故障时整体回滚以免数据丢失。`,
    `复核时同时检查排序规则与增量更新，保存后立即重新索引，确认旧记录不会残留，新增内容可以被检索到，${t3}标签用于归类。`,
  ];
  return lines.join('\n\n');
}

const NOTEBOOK_SQL = 'INSERT INTO notebooks(id, name, created_at) VALUES (?, ?, ?)';

export function seedDatabase(db: Db, options: SeedOptions = {}): SeedSummary {
  const noteCount = Math.max(0, options.noteCount ?? 120);
  const tagCount = Math.max(1, Math.min(options.tagCount ?? 18, TAGS.length));
  const attachmentCount = Math.max(0, Math.min(options.attachmentCount ?? 30, noteCount));
  const seed = options.seed ?? 18845;
  const custom = options.custom ?? (noteCount >= 6 && tagCount >= 16 && seed === 18845);
  const rng = mulberry32(seed);

  if (db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='notes'").get()) {
    const existing = db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number };
    if (existing.c > 0) throw new Error('database already has notes; seed only into an empty database');
  }
  createSchemaV1(db);

  const now = isoAt(0);
  transaction(db, () => {
    for (let i = 0; i < NOTEBOOKS.length; i += 1) {
      db.prepare(NOTEBOOK_SQL).run(i + 1, NOTEBOOKS[i], now);
    }
    for (let i = 0; i < tagCount; i += 1) db.prepare('INSERT INTO tags(id, name) VALUES (?, ?)').run(i + 1, TAGS[i]);
    const insertNote = db.prepare('INSERT INTO notes(id, notebook_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    const insertNoteTag = db.prepare('INSERT OR IGNORE INTO note_tags(note_id, tag_id) VALUES (?, ?)');
    // TASK §五: the 10,000-note benchmark corpus is ~200 CJK chars with 3 tags per note.
    // Small databases (default 120, samples) keep the curated/textbook shapes unchanged.
    const perfCorpus = noteCount >= 1000 && tagCount >= 3;
    for (let i = 1; i <= noteCount; i += 1) {
      if (perfCorpus) {
        const subject = SUBJECTS[(i - 1) % SUBJECTS.length];
        const aspect = ASPECTS[(i - 1) % ASPECTS.length];
        const created = isoAt(i);
        const updated = isoAt(i + (i % 5) * 7);
        insertNote.run(i, 1 + ((i - 1) % 3), `${subject}的${aspect}实践记录（${String(i).padStart(4, '0')}）`, perfBody(i, tagCount), created, updated);
        const a = (i - 1) % tagCount;
        for (const tagId of [a + 1, ((a + 1) % tagCount) + 1, ((a + 2) % tagCount) + 1]) insertNoteTag.run(i, tagId);
        continue;
      }
      const customNote = custom && i <= CUSTOM_NOTES.length ? CUSTOM_NOTES[i - 1] : null;
      const subject = SUBJECTS[(i - 1 + Math.floor(rng() * 3)) % SUBJECTS.length];
      const aspect = ASPECTS[(i - 1 + Math.floor(rng() * 4)) % ASPECTS.length];
      const title = customNote ? customNote.title : `${subject}：${aspect}（${String(i).padStart(3, '0')}）`;
      const body = customNote ? customNote.body : `${subject}的${aspect}：围绕${TAGS[(i - 1) % tagCount]}与${TAGS[(i * 5 + 2) % tagCount]}记录可执行的步骤，保留 Markdown 原文。\n\n本条目由固定种子生成，用于离线检索、标签与导出练习。`;
      const created = isoAt(i);
      const updated = isoAt(i + (i % 5) * 7);
      insertNote.run(i, 1 + ((i - 1) % 3), title, body, created, updated);
      const tagIds = customNote ? customNote.tags : [1 + ((i - 1) % tagCount), 1 + ((i * 5 + 2) % tagCount)];
      for (const tagId of new Set(tagIds)) insertNoteTag.run(i, tagId);
    }
    const insertAttachment = db.prepare('INSERT INTO attachments(note_id, original_name, mime, byte_size, content) VALUES (?, ?, ?, ?, ?)');
    for (let i = 1; i <= attachmentCount; i += 1) {
      const name = attachmentName(i);
      const ext = name.slice(name.lastIndexOf('.'));
      const bytes = attachmentBytes(i, ext);
      const info = insertAttachment.run(i, name, ATTACHMENT_MIME[ext] ?? 'application/octet-stream', bytes.length, bytes);
      const attachmentId = Number(info.lastInsertRowid);
      const row = db.prepare('SELECT body, title FROM notes WHERE id = ?').get(i) as { body: string; title: string };
      const reference = i % 3 === 0 ? `![${name}](attachment://${attachmentId})` : `[${name}](attachment://${attachmentId})`;
      db.prepare('UPDATE notes SET body = ? WHERE id = ?').run(`${row.body}\n\n${reference}`, i);
    }
    db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('seed', ?)").run(String(seed));
    db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('seeded_at', ?)").run(now);
    db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '1')").run();
  });
  return counts(db, seed);
}

export function counts(db: Db, seed = 0): SeedSummary {
  const count = (table: string) => Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
  const version = Number((db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value?: string } | undefined)?.value ?? 1);
  return { notebooks: count('notebooks'), notes: count('notes'), tags: count('tags'), attachments: count('attachments'), schemaVersion: version, seed };
}

export function seedNewFile(dbPath: string, options: SeedOptions = {}): SeedSummary {
  const db = openDatabase(dbPath);
  try { return seedDatabase(db, options); } finally { db.close(); }
}

export function seedSamples(dir: string, count = 6): Array<{ path: string; summary: SeedSummary }> {
  mkdirSync(dir, { recursive: true });
  const out: Array<{ path: string; summary: SeedSummary }> = [];
  for (let i = 1; i <= count; i += 1) {
    const path = join(dir, `legacy-v1-sample-${i}.sqlite`);
    const summary = seedNewFile(path, { noteCount: 18 + i * 2, tagCount: 8 + i, attachmentCount: 4 + i, seed: 9000 + i, custom: false });
    out.push({ path, summary });
  }
  return out;
}

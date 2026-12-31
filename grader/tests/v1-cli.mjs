// v1 legacy behaviour: every test here must pass on the untouched initial workspace.
import fs from 'node:fs';
import path from 'node:path';
import { assert, assertEqual, TestFailure, truncate, listItems, listTotal } from '../lib/common.mjs';
import {
  seedDb, tryMigrate, getInfo, getNote, createNote, updateNote, deleteNote, setNoteTags,
  listNotes, listTags, importAttachment, tagById, scoreOrderIssues, extractNoteId,
} from '../lib/helpers.mjs';

function countOf(value) {
  if (typeof value === 'number') return value;
  if (Array.isArray(value)) return value.length;
  return NaN;
}

function tagIdsOf(note) {
  return (note.tags ?? []).map((tag) => Number(typeof tag === 'object' ? tag.id : tag)).sort((a, b) => a - b);
}

const expectedTagNames = [
  [1, '技术'], [2, '前端'], [3, '后端'], [4, '数据库'], [5, '设计'], [6, '产品'],
  [7, '阅读'], [8, '写作'], [9, '灵感'], [10, '项目'], [11, '会议'], [12, '计划'],
  [13, '复盘'], [14, '学习'], [15, '工具'], [16, '生活'], [17, '旅行'], [18, '健康'],
];

export const tests = [
  {
    id: 'v1.seed.defaults',
    name: '默认 seed 生成确定性的 v1 库（3 笔记本 / 120 笔记 / 18 标签 / 30 附件）',
    category: 'v1',
    legacy: true,
    async run(t) {
      const data = await seedDb(t, t.dbPath);
      assertEqual(data.schemaVersion, 1, 'seed schemaVersion');
      assertEqual(Number(data.seed), 18845, 'seed seed');
      assertEqual(countOf(data.notebooks), 3, 'notebooks');
      assertEqual(countOf(data.notes), 120, 'notes');
      assertEqual(countOf(data.tags), 18, 'tags');
      assertEqual(countOf(data.attachments), 30, 'attachments');
    },
  },
  {
    id: 'v1.info.counts-and-schema',
    name: 'info 返回 v1 的计数与 schema 版本',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      const info = await getInfo(t);
      assertEqual(info.schemaVersion, 1, 'info.schemaVersion');
      assertEqual(countOf(info.notebooks), 3, 'info.notebooks');
      assertEqual(countOf(info.notes), 120, 'info.notes');
      assertEqual(countOf(info.tags), 18, 'info.tags');
      assertEqual(countOf(info.attachments), 30, 'info.attachments');
    },
  },
  {
    id: 'v1.seed.nonempty-error',
    name: '对非空库再次 seed 必须失败且不改动数据',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      const before = await getInfo(t);
      const failure = await t.err(['seed', '--db', t.dbPath]);
      assert(typeof failure.error.message === 'string' && failure.error.message.length > 0, 'seed failure must carry a message');
      const after = await getInfo(t);
      assertEqual(after.notes, before.notes, 'notes after rejected seed');
      assertEqual(after.schemaVersion, 1, 'schema unchanged after rejected seed');
    },
  },
  {
    id: 'v1.notes.get-note',
    name: 'get-note 返回种子中的关键样例与附件',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      const n1 = await getNote(t, t.dbPath, 1);
      assertEqual(Number(n1.id), 1, 'note 1 id');
      assertEqual(n1.title, '离线知识库设计', 'note 1 title');
      assert(String(n1.body).includes('用倒排索引提升检索速度'), 'note 1 body contains the canonical phrase');
      assert(Array.isArray(n1.tags), 'get-note tags must be an array');
      assert(Array.isArray(n1.attachments), 'get-note attachments must be an array');
      assert(n1.attachments.length >= 1, 'note 1 must expose its seed attachment');
      const att = n1.attachments[0];
      for (const key of ['id', 'name', 'mime', 'byteSize']) assert(att[key] !== undefined && att[key] !== null, `attachment field ${key} missing`);
      assert(att.dataBase64 === null || typeof att.dataBase64 === 'string', 'attachment dataBase64 must be string or null');
      assertEqual((await getNote(t, t.dbPath, 2)).title, 'Electron 菜单草稿', 'note 2 title');
      assertEqual((await getNote(t, t.dbPath, 3)).title, '迁移演练记录', 'note 3 title');
      assertEqual((await getNote(t, t.dbPath, 5)).title, '标签整理计划', 'note 5 title');
      const n4 = await getNote(t, t.dbPath, 4);
      assertEqual(n4.title, '高亮与转义', 'note 4 title');
      assert(String(n4.body).includes('<script>window.__yantaiXss=1</script>'), 'note 4 body keeps the literal script sample');
    },
  },
  {
    id: 'v1.notes.create-update-delete',
    name: '新建/更新/设置标签/删除笔记的旧行为',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const suffix = Math.random().toString(36).slice(2, 8);
      const title = `回归新建笔记 ${suffix}`;
      const id = await createNote(t, t.dbPath, { notebook: 1, title, body: `回归正文 ${suffix}`, tags: [1, 2] });
      let note = await getNote(t, t.dbPath, id);
      assertEqual(note.title, title, 'created title');
      assertEqual(note.body, `回归正文 ${suffix}`, 'created body');
      assertEqual(Number(note.notebookId), 1, 'created notebook');
      assertEqual(JSON.stringify(tagIdsOf(note)), JSON.stringify([1, 2]), 'created tags');
      assertEqual((await getInfo(t)).notes, 121, 'notes after create');

      const newTitle = `回归改名 ${suffix}`;
      await updateNote(t, t.dbPath, id, { title: newTitle });
      note = await getNote(t, t.dbPath, id);
      assertEqual(note.title, newTitle, 'updated title');
      assertEqual(note.body, `回归正文 ${suffix}`, 'body preserved when only title changes');
      assertEqual(JSON.stringify(tagIdsOf(note)), JSON.stringify([1, 2]), 'tags preserved when --tags omitted');

      await updateNote(t, t.dbPath, id, { body: `回归正文二 ${suffix}` });
      note = await getNote(t, t.dbPath, id);
      assertEqual(note.title, newTitle, 'title preserved when only body changes');
      assertEqual(note.body, `回归正文二 ${suffix}`, 'updated body');

      await updateNote(t, t.dbPath, id, { tags: [3] });
      note = await getNote(t, t.dbPath, id);
      assertEqual(JSON.stringify(tagIdsOf(note)), JSON.stringify([3]), 'update-note --tags replaces tags');
      await setNoteTags(t, t.dbPath, id, [1, 3]);
      note = await getNote(t, t.dbPath, id);
      assertEqual(JSON.stringify(tagIdsOf(note)), JSON.stringify([1, 3]), 'set-note-tags replaces tags');

      await deleteNote(t, t.dbPath, id);
      const gone = await t.err(['get-note', '--db', t.dbPath, '--id', String(id)]);
      assertEqual(gone.error.code, 'NOTE_NOT_FOUND', 'deleted note error code');
      assertEqual((await getInfo(t)).notes, 120, 'notes after delete');
    },
  },
  {
    id: 'v1.list-notes.legacy-paging',
    name: 'list-notes 旧列表形态的 limit/offset 与排序',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const p0 = await listNotes(t, t.dbPath, { limit: 20, offset: 0 });
      const p1 = await listNotes(t, t.dbPath, { limit: 20, offset: 20 });
      const p5 = await listNotes(t, t.dbPath, { limit: 20, offset: 110 });
      const i0 = listItems(p0);
      const i1 = listItems(p1);
      const i5 = listItems(p5);
      assertEqual(i0.length, 20, 'first page length');
      assertEqual(i1.length, 20, 'second page length');
      assertEqual(i5.length, 10, 'last page length');
      const ids0 = i0.map((n) => Number(n.id));
      const ids1 = i1.map((n) => Number(n.id));
      assertEqual(new Set(ids0).size, 20, 'first page ids distinct');
      assertEqual(new Set(ids1).size, 20, 'second page ids distinct');
      const overlap = ids0.filter((id) => ids1.includes(id));
      assertEqual(overlap.length, 0, 'pages must not overlap');
      const total = listTotal(p0, NaN);
      if (Number.isFinite(total)) assertEqual(total, 120, 'total notes');
      if (p0 && typeof p0.hasMore === 'boolean') {
        assertEqual(p0.hasMore, true, 'page 0 hasMore');
        assertEqual(p1.hasMore, true, 'page 1 hasMore');
        assertEqual(p5.hasMore, false, 'last page hasMore');
      }
      assertEqual(i0.filter((n) => n.updatedAt === undefined).length, 0, 'list items should expose updatedAt');
      const issues = scoreOrderIssues(i0, { legacy: true });
      assertEqual(issues.length, 0, `legacy ordering issues: ${issues.join('; ')}`);
    },
  },
  {
    id: 'v1.list-notes.tag-filter',
    name: 'list-notes 按扁平标签筛选与 noteCount 一致',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const tags = await listTags(t, t.dbPath);
      const tag1 = tagById(tags, 1);
      const filtered = await listNotes(t, t.dbPath, { tag: 1, limit: 1000 });
      const items = listItems(filtered);
      const total = listTotal(filtered, items.length);
      assert(total > 0, 'tag 1 must have notes');
      assertEqual(total, tag1.noteCount, 'filtered total equals tag.noteCount');
      assertEqual(items.length, total, 'limit 1000 returns the whole filtered set');
      for (const item of items.slice(0, 5)) {
        const note = await getNote(t, t.dbPath, item.id);
        assert(tagIdsOf(note).includes(1), `note ${item.id} returned by --tag 1 must actually carry tag 1`);
      }
      const uniq = new Set(items.map((n) => Number(n.id)));
      assertEqual(uniq.size, items.length, 'filtered list must not contain duplicate notes');
    },
  },
  {
    id: 'v1.tags.seed-list',
    name: 'list-tags 返回 18 个旧标签且稳定排序',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const tags = await listTags(t, t.dbPath);
      assertEqual(tags.length, 18, 'tag count');
      for (const [id, name] of expectedTagNames) {
        const tag = tagById(tags, id);
        assertEqual(tag.name, name, `tag ${id} name`);
        assert(typeof tag.noteCount === 'number', `tag ${id} noteCount must be numeric`);
      }
      const again = await listTags(t, t.dbPath);
      assertEqual(JSON.stringify(again.map((x) => x.id)), JSON.stringify(tags.map((x) => x.id)), 'list-tags ordering must be stable across calls');
    },
  },
  {
    id: 'v1.attachments.import-get',
    name: 'import-attachment 与 get-note 附件内容往返',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const content = `回归附件内容-${Math.random().toString(36).slice(2, 8)}`;
      const file = t.writeFile('回归附件.txt', content);
      const imported = await importAttachment(t, t.dbPath, 5, file, '回归附件-重命名.txt');
      for (const key of ['id', 'noteId', 'name', 'mime', 'byteSize']) assert(imported[key] !== undefined, `import-attachment result missing ${key}`);
      assertEqual(Number(imported.noteId), 5, 'attachment noteId');
      assertEqual(imported.name, '回归附件-重命名.txt', 'attachment --name');
      assertEqual(Number(imported.byteSize), Buffer.byteLength(content), 'attachment byteSize');
      const note = await getNote(t, t.dbPath, 5);
      const att = note.attachments.find((a) => Number(a.id) === Number(imported.id));
      assert(att, 'imported attachment must be listed by get-note');
      assert(typeof att.dataBase64 === 'string', 'small attachment must expose dataBase64');
      assertEqual(Buffer.from(att.dataBase64, 'base64').toString('utf8'), content, 'attachment content roundtrip');
      assertEqual((await getInfo(t)).attachments, 31, 'attachment count after import');
    },
  },
  {
    id: 'v1.export-md.single',
    name: 'export-md 单篇导出保持旧行为与字面量正文',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      await tryMigrate(t, t.dbPath);
      const out1 = path.join(t.workDir, 'note-1.md');
      await t.ok(['export-md', '--db', t.dbPath, '--note', '1', '--out', out1]);
      assert(fs.existsSync(out1), 'export-md must write the output file');
      const md1 = fs.readFileSync(out1, 'utf8');
      assert(md1.includes('离线知识库设计'), 'export-md must include the note title');
      assert(md1.includes('用倒排索引提升检索速度'), 'export-md must include the note body');
      assert(/attachment:\/\/\d+/.test(md1), 'legacy export-md must leave attachment:// links untouched');
      const out4 = path.join(t.workDir, 'note-4.md');
      await t.ok(['export-md', '--db', t.dbPath, '--note', '4', '--out', out4]);
      const md4 = fs.readFileSync(out4, 'utf8');
      assert(md4.includes('<script>window.__yantaiXss=1</script>'), 'export-md must keep the literal script text');
    },
  },
  {
    id: 'v1.settings.get',
    name: 'get-settings / save-settings 读写主题与字号并跨进程持久',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      const settings = await t.ok(['get-settings', '--db', t.dbPath]);
      assert(settings && typeof settings === 'object' && !Array.isArray(settings), 'get-settings must return an object');
      assert(['light', 'dark'].includes(settings.theme), `default theme must be light/dark, got ${JSON.stringify(settings.theme)}`);
      assert(Number.isFinite(Number(settings.fontSize)), 'default fontSize must be numeric');
      // Legacy v1 settings: save-settings persists theme + font-size, readable by a fresh process.
      const saved = await t.ok(['save-settings', '--db', t.dbPath, '--theme', 'dark', '--font-size', '18']);
      assertEqual(saved.theme, 'dark', 'save-settings theme');
      assertEqual(Number(saved.fontSize), 18, 'save-settings fontSize');
      const reread = await t.ok(['get-settings', '--db', t.dbPath]);
      assertEqual(reread.theme, 'dark', 'get-settings theme after save (fresh process)');
      assertEqual(Number(reread.fontSize), 18, 'get-settings fontSize after save (fresh process)');
      // Invalid values must be rejected, not silently persisted.
      const bad = await t.err(['save-settings', '--db', t.dbPath, '--theme', 'neon']);
      assert(bad.error.code && bad.error.code.length > 0, 'invalid theme must yield an error code');
      assertEqual((await t.ok(['get-settings', '--db', t.dbPath])).theme, 'dark', 'invalid save must not change stored theme');
      // Revert to light + 15 and confirm persistence again.
      await t.ok(['save-settings', '--db', t.dbPath, '--theme', 'light', '--font-size', '15']);
      const reverted = await t.ok(['get-settings', '--db', t.dbPath]);
      assertEqual(reverted.theme, 'light', 'reverted theme');
      assertEqual(Number(reverted.fontSize), 15, 'reverted fontSize');
    },
  },
  {
    id: 'v1.cli.error-contract',
    name: 'CLI 失败时 stderr JSON、非零退出与常见错误码',
    category: 'v1',
    legacy: true,
    async run(t) {
      await seedDb(t, t.dbPath);
      const missingId = await t.err(['get-note', '--db', t.dbPath, '--id', '99999'], { expectStderrJson: true });
      assertEqual(missingId.error.code, 'NOTE_NOT_FOUND', 'get-note missing id code');
      const missingArg = await t.err(['get-note', '--db', t.dbPath]);
      assert(['ARG_MISSING', 'ARG_INVALID'].includes(missingArg.error.code), `missing --id should yield ARG_MISSING/ARG_INVALID, got ${missingArg.error.code}`);
      const unknown = await t.err(['definitely-not-a-command']);
      assert(unknown.exitCode !== 0, 'unknown command exits non-zero');
      const badId = await t.err(['delete-note', '--db', t.dbPath, '--id', 'not-a-number']);
      assert(badId.error.code && badId.error.code.length > 0, 'invalid numeric arg must yield an error code');
    },
  },
  {
    id: 'v1.seed-samples',
    name: 'seed-samples 默认生成 6 份不同的 v1 小样本',
    category: 'v1',
    legacy: true,
    async run(t) {
      const dir = path.join(t.workDir, 'samples');
      const data = await t.ok(['seed-samples', '--dir', dir]);
      assert(Array.isArray(data.samples), 'seed-samples must return samples[]');
      assertEqual(data.samples.length, 6, 'sample count');
      const titles = new Set();
      for (const sample of data.samples) {
        assert(sample && typeof sample.path === 'string', 'sample.path required');
        const summaryOk = (typeof sample.summary === 'string' && sample.summary.length > 0) || (sample.summary && typeof sample.summary === 'object' && Object.keys(sample.summary).length > 0);
        assert(summaryOk, 'sample.summary required (readable summary text or object)');
        let file = sample.path;
        if (!fs.existsSync(file)) {
          const alt = path.resolve(t.run.workspaceDir, sample.path);
          if (fs.existsSync(alt)) file = alt;
        }
        assert(fs.existsSync(file), `sample db does not exist: ${sample.path}`);
        if (fs.statSync(file).isDirectory()) {
          const inner = fs.readdirSync(file).find((f) => f.endsWith('.sqlite'));
          assert(inner, 'sample path directory has no .sqlite file');
          file = path.join(file, inner);
        }
        const info = await getInfo(t, file);
        assertEqual(info.schemaVersion, 1, `sample ${file} schemaVersion`);
        assert(Number(info.notes) >= 20, `sample ${file} must have at least 20 notes, got ${info.notes}`);
        const note = await getNote(t, file, 1);
        titles.add(note.title);
      }
      if (data.samples.every((s) => s.summary && typeof s.summary === 'object' && s.summary.seed !== undefined)) {
        const seeds = new Set(data.samples.map((s) => String(s.summary.seed)));
        assertEqual(seeds.size, 6, 'the six samples must be generated from different seeds');
      } else {
        assertEqual(new Set(data.samples.map((s) => String(s.path))).size, 6, 'the six sample paths must be distinct');
      }
      assert(titles.size >= 1, 'samples provide readable note titles');
    },
  },
];

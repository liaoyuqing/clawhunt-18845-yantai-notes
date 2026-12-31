// Change 3: ZIP export with attachment links, encoding, collisions, missing attachments and manifest.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assert, assertEqual, assertIncludes, sha256Hex, truncate } from '../lib/common.mjs';
import {
  seedV2, createNote, updateNote, getInfo, getNote, listTags, importAttachment, exportZip, zipMap,
  zipManifest, zipEntriesExcludingDirs, assertNoDirEscapes,
} from '../lib/helpers.mjs';

const rnd = () => Math.random().toString(36).slice(2, 8);

async function addAttachment(t, db, noteId, { name, content, label }) {
  const local = t.writeFile(`local-${label ?? rnd()}.bin`, content);
  const imported = await importAttachment(t, db, noteId, local, name);
  return { ...imported, content: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), expectedSha: sha256Hex(Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')) };
}

function attachmentEntries(manifest) {
  assert(Array.isArray(manifest.attachments), 'manifest.attachments must be an array');
  return manifest.attachments;
}

function assertEncodedBasename(basename, originalName) {
  assert(!/\s/.test(basename), `attachment file name must not contain raw whitespace: ${basename}`);
  assert(!/[()#?]/.test(basename), `attachment file name must percent-encode reserved chars: ${basename}`);
  assert(!/%(?![0-9A-Fa-f]{2})/.test(basename), `attachment file name contains an invalid raw percent sequence: ${basename}`);
  let decoded;
  try { decoded = decodeURIComponent(basename); } catch { throw new Error(`attachment file name is not valid percent-encoding: ${basename}`); }
  assertEqual(decoded, originalName, 'decoded attachment file name must equal the original name');
}

function zipFilesWithPrefix(files, prefix) {
  return files.filter((name) => name.startsWith(prefix));
}

export const tests = [
  {
    id: 'export.zip.structure-and-manifest',
    name: 'ZIP 结构、notes/attachments 命名与 manifest 固定字段',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '导出结构样本', body: '占位正文' });
      const a = await addAttachment(t, db, note, { name: '架构 草图 (初稿).svg', content: '<svg xmlns="http://www.w3.org/2000/svg"><text>架构</text></svg>', label: 'svg' });
      const b = await addAttachment(t, db, note, { name: '说明 文档.txt', content: '说明内容UNIQUE-123', label: 'txt' });
      const unused = await addAttachment(t, db, note, { name: '未引用.png', content: 'unused-payload', label: 'png' });
      const body = `## 小节\n\n![架构](attachment://${a.id})\n\n[说明](attachment://${b.id})\n`;
      await updateNote(t, db, note, { body });
      const out = path.join(t.exportDir, 'structure.zip');
      const result = await exportZip(t, db, { note, out });
      assert(fs.existsSync(out), 'export-zip must write the ZIP file');
      assertEqual(result.noteCount, 1, 'noteCount');
      assertEqual(result.attachmentCount, 2, 'attachmentCount counts only referenced attachments');
      assert(Array.isArray(result.missing) && result.missing.length === 0, 'missing must be empty');
      const map = zipMap(out);
      const files = zipEntriesExcludingDirs(map);
      assertNoDirEscapes(files);
      assertEqual(files.length, 4, `ZIP should contain manifest + 1 note + 2 attachments, got: ${files.join(', ')}`);
      assert(files.includes('manifest.json'), 'manifest.json at root');
      assert(files.includes(`notes/note-${note}.md`), 'note markdown path notes/note-<id>.md');
      assert(!files.some((f) => f.endsWith('note-1.md') && note !== 1), 'unselected seed notes must not be exported');
      const manifest = zipManifest(map);
      assertEqual(manifest.version, 1, 'manifest.version');
      assert(Array.isArray(manifest.notes) && manifest.notes.length === 1, 'manifest.notes has one entry');
      assert(Array.isArray(manifest.attachments), 'manifest.attachments array');
      assert(Array.isArray(manifest.missing), 'manifest.missing array');
      assertEqual(manifest.missing.length, 0, 'manifest.missing empty');
      assertEqual(JSON.stringify(manifest.notes[0].id), JSON.stringify(note), 'manifest note id');
      assertEqual(manifest.notes[0].title, '导出结构样本', 'manifest note title');
      assertEqual(manifest.notes[0].file, `notes/note-${note}.md`, 'manifest note file');
      const entries = attachmentEntries(manifest);
      assertEqual(entries.length, 2, 'manifest attachments length');
      const byId = new Map(entries.map((entry) => [Number(entry.id), entry]));
      for (const att of [a, b]) {
        const entry = byId.get(Number(att.id));
        assert(entry, `manifest must list attachment ${att.id}`);
        for (const key of ['id', 'name', 'file', 'sha256', 'noteIds']) assert(entry[key] !== undefined, `manifest attachment missing ${key}`);
        assertEqual(entry.name, att.name, 'manifest attachment original name');
        assertEqual(entry.sha256, att.expectedSha, 'manifest attachment sha256');
        assert(entry.file.startsWith('attachments/'), `attachment file must live under attachments/: ${entry.file}`);
        assert(Array.isArray(entry.noteIds) && entry.noteIds.map(Number).includes(note), 'attachment noteIds must include the exporting/referencing note');
        assert(files.includes(entry.file), `manifest attachment file must exist in ZIP: ${entry.file}`);
        assertEqual(map.get(entry.file).data.toString('base64'), att.content.toString('base64'), 'ZIP attachment bytes equal imported content');
      }
      const unusedEntry = entries.find((entry) => Number(entry.id) === Number(unused.id));
      assert(!unusedEntry, 'unreferenced attachment must not be in manifest');
      assert(!files.some((f) => f.includes('未引用') || f.includes('%E6%9C%AA%E5%BC%95%E7%94%A8')), 'unreferenced attachment must not be copied');
      const md = map.get(`notes/note-${note}.md`).data.toString('utf8');
      let expectedBody = body;
      for (const entry of entries) {
        expectedBody = expectedBody.split(`attachment://${entry.id}`).join(`../${entry.file}`);
      }
      assertEqual(md, `# 导出结构样本\n\n${expectedBody}\n`, 'note markdown content format with rewritten attachment links');
      assert(!md.includes('attachment://'), 'all valid attachment links must be rewritten');
      for (const entry of entries) {
        assertIncludes(md, `../${entry.file}`, 'note markdown must link to the manifest file relatively');
      }
    },
  },
  {
    id: 'export.zip.markdown-format',
    name: '笔记 Markdown 固定为 # 标题\n\n正文\n 且仅用 LF',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const title = '格式#样本 [x]';
      const body = '第一行\n第二行 **加粗** <b>literal</b>\n- 列表项';
      const note = await createNote(t, db, { title, body });
      const out = path.join(t.exportDir, 'format.zip');
      await exportZip(t, db, { note, out });
      const map = zipMap(out);
      const md = map.get(`notes/note-${note}.md`).data.toString('utf8');
      assertEqual(md, `# ${title}\n\n${body}\n`, 'markdown export content');
      assert(!md.includes('\r'), 'markdown must use LF only');
      const manifest = zipManifest(map);
      assertEqual(manifest.notes[0].title, title, 'title preserved verbatim in manifest');
      assertEqual(manifest.notes[0].file, `notes/note-${note}.md`, 'note file path');
      assertEqual(manifest.attachments.length, 0, 'no attachments');
      assertEqual(manifest.missing.length, 0, 'no missing');
    },
  },
  {
    id: 'export.zip.attachment-links-encoding',
    name: '附件文件名的空格/括号/#/?/% 百分号编码，Markdown 链接同步使用相对路径',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '链接编码样本', body: '占位' });
      const atts = [
        await addAttachment(t, db, note, { name: '架构 草图 (初稿).svg', content: '<svg>草稿</svg>', label: 'a' }),
        await addAttachment(t, db, note, { name: '报价 #1?.txt', content: '报价内容', label: 'b' }),
        await addAttachment(t, db, note, { name: '100% 完成.md', content: '百分比内容', label: 'c' }),
      ];
      const body = atts.map((att, i) => `[附件${i}](attachment://${att.id})`).join('\n\n') + '\n';
      await updateNote(t, db, note, { body });
      const out = path.join(t.exportDir, 'encoding.zip');
      await exportZip(t, db, { note, out });
      const map = zipMap(out);
      const manifest = zipManifest(map);
      const md = map.get(`notes/note-${note}.md`).data.toString('utf8');
      for (const att of atts) {
        const entry = manifest.attachments.find((x) => Number(x.id) === Number(att.id));
        assert(entry, `missing manifest entry for ${att.name}`);
        const basename = entry.file.slice('attachments/'.length);
        assertEqual(entry.file, `attachments/${basename}`, 'attachment file must be directly under attachments/');
        assertEncodedBasename(basename, att.name);
        assert(basename !== att.name, `reserved characters must make the stored name differ from the raw name: ${att.name}`);
        assert(map.has(entry.file), `ZIP must contain ${entry.file}`);
        const labelIndex = atts.indexOf(att);
        const re = new RegExp(`\\[附件${labelIndex}\\]\\(\\.\\./attachments/([^)]+)\\)`);
        const match = md.match(re);
        assert(match, `markdown must rewrite 附件${labelIndex} as a relative ../attachments/ link`);
        assertEqual(match[1], basename, 'markdown link basename must equal the manifest file basename');
      }
      assert(!md.includes('attachment://'), 'valid links replaced');
    },
  },
  {
    id: 'export.zip.reuse-same-content',
    name: '不同原始文件名引用相同内容时链接/清单一致（可复用同一文件）',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '复用样本', body: '占位' });
      const content = '相同内容-REUSE-' + rnd();
      const a = await addAttachment(t, db, note, { name: '复用甲.txt', content, label: 'r1' });
      const b = await addAttachment(t, db, note, { name: '复用乙.txt', content, label: 'r2' });
      await updateNote(t, db, note, { body: `[甲](attachment://${a.id})\n[乙](attachment://${b.id})\n` });
      const out = path.join(t.exportDir, 'reuse.zip');
      await exportZip(t, db, { note, out });
      const map = zipMap(out);
      const manifest = zipManifest(map);
      const files = zipEntriesExcludingDirs(map);
      const attachmentFiles = zipFilesWithPrefix(files, 'attachments/');
      assert(attachmentFiles.length >= 1 && attachmentFiles.length <= 2, `two same-content attachments may share one file or use two, got ${attachmentFiles.join(', ')}`);
      const ea = manifest.attachments.find((x) => Number(x.id) === Number(a.id));
      const eb = manifest.attachments.find((x) => Number(x.id) === Number(b.id));
      assert(ea && eb, 'manifest must list both attachment ids');
      assertEqual(ea.sha256, eb.sha256, 'sha256 equal for identical content');
      assertEqual(ea.sha256, sha256Hex(Buffer.from(content, 'utf8')), 'sha256 equals the content hash');
      for (const entry of [ea, eb]) {
        assert(map.has(entry.file), `manifest file must exist in ZIP: ${entry.file}`);
      }
      const md = map.get(`notes/note-${note}.md`).data.toString('utf8');
      for (const [label, entry] of [['甲', ea], ['乙', eb]]) {
        const re = new RegExp(`\\[${label}\\]\\(\\.\\./attachments/([^)]+)\\)`);
        const match = md.match(re);
        assert(match, `markdown must rewrite the ${label} link`);
        assertEqual(`attachments/${match[1]}`, entry.file, `markdown link for ${label} must target its own manifest file`);
        assertEqual(map.get(entry.file).data.toString('base64'), Buffer.from(content, 'utf8').toString('base64'), `bytes for ${label} match the shared content`);
      }
      if (attachmentFiles.length === 1) {
        assertEqual(ea.file, eb.file, 'a single stored file must be referenced by both manifest entries');
      }
    },
  },  {
    id: 'export.zip.collision-disambiguation',
    name: '同名不同内容生成不冲突文件名，且 md 链接指向正确内容',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '碰撞样本', body: '占位' });
      const contentA = '版本一-' + rnd();
      const contentB = '版本二-' + rnd();
      const contentC = '版本三-' + rnd();
      const a = await addAttachment(t, db, note, { name: '报告.txt', content: contentA, label: 'c1' });
      const b = await addAttachment(t, db, note, { name: '报告.txt', content: contentB, label: 'c2' });
      const hashB = crypto.createHash('sha256').update(Buffer.from(contentB, 'utf8')).digest('hex').slice(0, 8);
      const c = await addAttachment(t, db, note, { name: `报告-${hashB}.txt`, content: contentC, label: 'c3' });
      const body = `[甲](attachment://${a.id})\n[乙](attachment://${b.id})\n[丙](attachment://${c.id})\n`;
      await updateNote(t, db, note, { body });
      const out = path.join(t.exportDir, 'collision.zip');
      await exportZip(t, db, { note, out });
      const map = zipMap(out);
      const manifest = zipManifest(map);
      const files = zipEntriesExcludingDirs(map).filter((f) => f.startsWith('attachments/'));
      assertEqual(files.length, 3, `all three different contents need three files, got ${files.join(', ')}`);
      assertEqual(new Set(files).size, 3, 'colliding names must be disambiguated into distinct files');
      const md = map.get(`notes/note-${note}.md`).data.toString('utf8');
      const expected = [['甲', a, contentA], ['乙', b, contentB], ['丙', c, contentC]];
      for (const [label, att, content] of expected) {
        const entry = manifest.attachments.find((x) => Number(x.id) === Number(att.id));
        assert(entry, `manifest missing attachment ${att.id}`);
        assert(map.has(entry.file), `missing ZIP file ${entry.file}`);
        const expectedSha = sha256Hex(Buffer.from(content, 'utf8'));
        assertEqual(entry.sha256, expectedSha, `sha256 for ${label}`);
        assertEqual(sha256Hex(map.get(entry.file).data), expectedSha, `ZIP bytes for ${label} must match its own content`);
        const re = new RegExp(`\\[${label}\\]\\(\\.\\./attachments/([^)]+)\\)`);
        const match = md.match(re);
        assert(match, `md must contain a rewritten link for ${label}`);
        assertEqual(decodeURIComponent(match[1]), decodeURIComponent(entry.file.slice('attachments/'.length)), `link for ${label} points at its manifest file`);
      }
    },
  },
  {
    id: 'export.zip.missing-attachment',
    name: '缺失附件不丢链：保留 attachment://、导出成功并写入 manifest.missing',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '缺失样本', body: '占位' });
      const valid = await addAttachment(t, db, note, { name: '有效.txt', content: '有效内容', label: 'm1' });
      const body = `[有效](attachment://${valid.id})\n[缺失一](attachment://999991)\n![缺失二](attachment://999992)\n`;
      await updateNote(t, db, note, { body });
      const out = path.join(t.exportDir, 'missing.zip');
      const result = await exportZip(t, db, { note, out });
      assert(fs.existsSync(out), 'export must still succeed with missing attachments');
      const map = zipMap(out);
      const manifest = zipManifest(map);
      const md = map.get(`notes/note-${note}.md`).data.toString('utf8');
      assertIncludes(md, 'attachment://999991', 'missing link 1 must remain verbatim in markdown');
      assertIncludes(md, 'attachment://999992', 'missing link 2 must remain verbatim in markdown');
      assertIncludes(md, `../${manifest.attachments[0].file}`, 'valid link still rewritten');
      assertEqual(result.missing.length, 2, 'CLI result.missing length');
      assertEqual(manifest.missing.length, 2, 'manifest.missing length');
      for (const missingId of [999991, 999992]) {
        const entry = manifest.missing.find((x) => Number(x.attachmentId) === missingId);
        assert(entry, `missing entry for ${missingId}`);
        assertEqual(Number(entry.noteId), Number(note), 'missing noteId');
        assert(String(entry.reference).includes(`attachment://${missingId}`), `missing reference must contain attachment://${missingId}, got ${JSON.stringify(entry.reference)}`);
      }
      assertEqual(manifest.attachments.length, 1, 'only valid attachment in manifest.attachments');
      assertEqual(zipEntriesExcludingDirs(map).filter((f) => f.startsWith('attachments/')).length, 1, 'only valid attachment file copied');
    },
  },
  {
    id: 'export.zip.only-referenced-and-selected',
    name: '仅导出选中笔记与被引用附件（含跨笔记引用、排除未引用附件）',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const selected = await createNote(t, db, { title: '被选中笔记', body: '占位' });
      const other = await createNote(t, db, { title: '未选中笔记', body: '占位' });
      const used = await addAttachment(t, db, selected, { name: '被引用.txt', content: '引用内容', label: 's1' });
      const unused = await addAttachment(t, db, selected, { name: '未引用.txt', content: '未引用内容', label: 's2' });
      const cross = await addAttachment(t, db, other, { name: '跨笔记.txt', content: '跨笔记内容', label: 's3' });
      await updateNote(t, db, selected, { body: `[用](attachment://${used.id})\n[跨](attachment://${cross.id})\n` });
      await updateNote(t, db, other, { body: `[跨](attachment://${cross.id})\n` });
      const out = path.join(t.exportDir, 'selected.zip');
      const result = await exportZip(t, db, { note: selected, out });
      const map = zipMap(out);
      const manifest = zipManifest(map);
      const files = zipEntriesExcludingDirs(map);
      assertEqual(manifest.notes.length, 1, 'only selected note in manifest');
      assertEqual(Number(manifest.notes[0].id), Number(selected), 'selected note id');
      assert(!files.includes(`notes/note-${other}.md`), 'unselected note markdown must not be exported');
      assert(files.includes(`notes/note-${selected}.md`), 'selected note markdown exported');
      const attIds = manifest.attachments.map((x) => Number(x.id)).sort((x, y) => x - y);
      assertEqual(attIds.join(','), [used.id, cross.id].map(Number).sort((x, y) => x - y).join(','), 'only referenced attachments (including cross-note) in manifest');
      assert(!attIds.includes(Number(unused.id)), 'unreferenced attachment excluded');
      assertEqual(result.noteCount, 1, 'noteCount');
      assertEqual(manifest.missing.length, 0, 'no missing');
      const crossEntry = manifest.attachments.find((x) => Number(x.id) === Number(cross.id));
      assertEqual([...new Set(crossEntry.noteIds.map(Number))].sort((x, y) => x - y).join(','), String(selected), 'cross-note attachment noteIds lists exactly the selected referencing notes');
      assert(!crossEntry.noteIds.map(Number).includes(other), 'unselected referencing note must not be listed in noteIds');
      assert(files.includes(crossEntry.file), 'cross-note attachment file copied');
    },
  },
  {
    id: 'export.zip.manifest-deterministic',
    name: '同一输入重复导出 manifest 与内容稳定，不写时间戳',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '稳定清单样本', body: '占位' });
      const att = await addAttachment(t, db, note, { name: '稳定 附件 (一).txt', content: '稳定内容', label: 'd1' });
      await updateNote(t, db, note, { body: `[附件](attachment://${att.id})\n` });
      const out1 = path.join(t.exportDir, 'deterministic-1.zip');
      const out2 = path.join(t.exportDir, 'deterministic-2.zip');
      await exportZip(t, db, { note, out: out1 });
      await createNote(t, db, { title: '无关新增笔记', body: '不影响导出' });
      await exportZip(t, db, { note, out: out2 });
      const m1 = zipMap(out1);
      const m2 = zipMap(out2);
      const f1 = zipEntriesExcludingDirs(m1).sort();
      const f2 = zipEntriesExcludingDirs(m2).sort();
      assertEqual(f1.join('|'), f2.join('|'), 'entry names must be stable');
      for (const name of f1) assertEqual(sha256Hex(m1.get(name).data), sha256Hex(m2.get(name).data), `entry content must be stable: ${name}`);
      const text1 = m1.get('manifest.json').data.toString('utf8');
      const text2 = m2.get('manifest.json').data.toString('utf8');
      assertEqual(text1, text2, 'manifest.json bytes must be deterministic');
      assert(!/\d{4}-\d{2}-\d{2}T/.test(text1), 'manifest must not embed ISO timestamps');
      assert(!/"(exportedAt|createdAt|generatedAt|timestamp)"/.test(text1), 'manifest must not embed timestamp fields');
    },
  },
  {
    id: 'export.zip.readonly-source',
    name: '导出只读源库：数据库文件、笔记正文、标签与附件记录前后一致',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const note = await createNote(t, db, { title: '只读源样本', body: '占位' });
      const att = await addAttachment(t, db, note, { name: '只读 附件.txt', content: '只读内容', label: 'ro' });
      const body = `[附件](attachment://${att.id})\n原文保持\n`;
      await updateNote(t, db, note, { body });
      const dirBefore = JSON.stringify(t.snapshotDbDir());
      const infoBefore = JSON.stringify(await getInfo(t, db));
      const noteBefore = JSON.stringify(await getNote(t, db, note));
      const tagsBefore = JSON.stringify(await listTags(t, db));
      const out = path.join(t.exportDir, 'readonly.zip');
      const relOut = path.relative(t.run.workspaceDir, path.join(t.exportDir, 'readonly-relative.zip'));
      await exportZip(t, db, { note, out });
      await t.ok(['export-zip', '--db', db, '--out', relOut, '--note', String(note)]);
      assert(fs.existsSync(path.join(t.exportDir, 'readonly-relative.zip')), 'relative --out must resolve against the CLI cwd');
      assertEqual(JSON.stringify(t.snapshotDbDir()), dirBefore, 'export-zip must not modify any file in the DB directory');
      assertEqual(JSON.stringify(await getInfo(t, db)), infoBefore, 'info unchanged after export');
      assertEqual(JSON.stringify(await getNote(t, db, note)), noteBefore, 'note body/attachments unchanged after export (no link rewriting in DB)');
      assertEqual(JSON.stringify(await listTags(t, db)), tagsBefore, 'tags unchanged after export');
      assertIncludes((await getNote(t, db, note)).body, 'attachment://' + att.id, 'source body keeps attachment:// link');
      assertEqual(zipManifest(zipMap(out)).missing.length, 0, 'valid export has no missing entries');
    },
  },
  {
    id: 'export.zip.multiple-notes',
    name: 'export-zip --notes 多选导出',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const n1 = await createNote(t, db, { title: '多选一', body: '占位' });
      const n2 = await createNote(t, db, { title: '多选二', body: '占位' });
      const n3 = await createNote(t, db, { title: '多选三', body: '占位' });
      const a1 = await addAttachment(t, db, n1, { name: '多选 附件一.txt', content: '多选内容一', label: 'mn1' });
      const a2 = await addAttachment(t, db, n2, { name: '多选 附件二.txt', content: '多选内容二', label: 'mn2' });
      await updateNote(t, db, n1, { body: `[一](attachment://${a1.id})\n` });
      await updateNote(t, db, n2, { body: `[二](attachment://${a2.id})\n` });
      const out = path.join(t.exportDir, 'multiple.zip');
      const result = await exportZip(t, db, { notes: [n1, n2], out });
      assertEqual(result.noteCount, 2, 'noteCount for two notes');
      const map = zipMap(out);
      const manifest = zipManifest(map);
      assertEqual(manifest.notes.map((x) => Number(x.id)).sort((x, y) => x - y).join(','), [n1, n2].sort((x, y) => x - y).join(','), 'manifest notes are exactly the selected ids');
      const files = zipEntriesExcludingDirs(map);
      assert(files.includes(`notes/note-${n1}.md`) && files.includes(`notes/note-${n2}.md`), 'both selected markdown files exist');
      assert(!files.includes(`notes/note-${n3}.md`), 'unselected third note absent');
      const attIds = manifest.attachments.map((x) => Number(x.id)).sort((x, y) => x - y);
      assertEqual(attIds.join(','), [a1.id, a2.id].map(Number).sort((x, y) => x - y).join(','), 'attachments from both selected notes exported');
      for (const id of [n1, n2]) {
        const md = map.get(`notes/note-${id}.md`).data.toString('utf8');
        assert(!md.includes('attachment://'), `all links rewritten in note ${id}`);
      }
    },
  },
  {
    id: 'export.zip.requires-note',
    name: 'export-zip 没有任何选中笔记时报错',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const out = path.join(t.exportDir, 'none.zip');
      const failure = await t.err(['export-zip', '--db', db, '--out', out]);
      assert(['ARG_MISSING', 'ARG_INVALID'].includes(failure.error.code), `expected ARG_MISSING/ARG_INVALID, got ${failure.error.code}`);
      assert(!fs.existsSync(out), 'no ZIP should be created when no note is selected');
      await t.err(['export-zip', '--db', db, '--out', out, '--notes', '']);
    },
  },
  {
    id: 'export.zip.note-not-found',
    name: 'export-zip 选中不存在的笔记返回 NOTE_NOT_FOUND',
    category: 'export',
    async run(t) {
      const db = await seedV2(t);
      const out = path.join(t.exportDir, 'notfound.zip');
      const failure = await t.err(['export-zip', '--db', db, '--out', out, '--note', '999999']);
      assertEqual(failure.error.code, 'NOTE_NOT_FOUND', 'missing note error code');
    },
  },
];

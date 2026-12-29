// Change 4: v1 -> v2 migration, backups, atomic rollback/fault injection, idempotency, data fidelity.
import fs from 'node:fs';
import path from 'node:path';
import { assert, assertEqual, assertIncludes, sha256Hex, truncate, listItems } from '../lib/common.mjs';
import {
  seedDb, seedV2, migrateDb, migrateStatus, getInfo, getNote, listTags, listNotes,
  createNote, updateNote, importAttachment, createTag, backupFiles, search, rebuildSearch,
} from '../lib/helpers.mjs';

const rnd = () => Math.random().toString(36).slice(2, 8);

function tagIdsOf(note) {
  return (note.tags ?? []).map((tag) => Number(typeof tag === 'object' ? tag.id : tag)).sort((a, b) => a - b);
}

function noteCore(note) {
  return {
    id: Number(note.id), notebookId: Number(note.notebookId), title: note.title, body: note.body,
    createdAt: note.createdAt, updatedAt: note.updatedAt, tagIds: tagIdsOf(note),
    attachments: (note.attachments ?? []).map((a) => ({
      id: Number(a.id), name: a.name, mime: a.mime, byteSize: Number(a.byteSize),
      dataBase64: a.dataBase64 ?? null,
    })).sort((a, b) => a.id - b.id),
  };
}

async function seedWithFidelityFixture(t, db) {
  await seedDb(t, db);
  const suffix = rnd();
  const title = `迁移保真样本-${suffix}`;
  const noteId = await createNote(t, db, { notebook: 2, title, body: `迁移保真正文-${suffix}`, tags: [1, 2] });
  const file = t.writeFile(`迁移附件-${suffix}.txt`, `迁移附件内容-${suffix}`);
  const att = await importAttachment(t, db, noteId, file, `迁移附件名-${suffix}.txt`);
  const body = `正文引用附件\n[附件](attachment://${att.id})\n`;
  await updateNote(t, db, noteId, { body });
  return { noteId, attId: Number(att.id), title, body, suffix };
}

async function snapshotFidelity(t, db, noteId) {
  const info = await getInfo(t, db);
  const note = await getNote(t, db, noteId);
  const first = await getNote(t, db, 1);
  const fourth = await getNote(t, db, 4);
  const tags = (await listTags(t, db)).map((x) => ({ id: Number(x.id), name: x.name, noteCount: Number(x.noteCount) }));
  const all = await listNotes(t, db, { limit: 500, offset: 0 });
  const allItems = listItems(all);
  return {
    info: { schemaVersion: info.schemaVersion, notes: info.notes, tags: info.tags, attachments: info.attachments, notebooks: info.notebooks },
    note: noteCore(note), first: noteCore(first), fourth: noteCore(fourth), tags,
    listIds: allItems.map((x) => Number(x.id)),
  };
}

async function assertFaultRollback(t, stage) {
  const db = t.dbPath;
  await seedDb(t, db);
  await importAttachment(t, db, 1, t.writeFile('故障附件.txt', '故障前内容'), '故障附件.txt');
  const noteId = await createNote(t, db, { notebook: 1, title: '故障注入保真样本', body: '故障前正文', tags: [1, 2] });
  const before = await snapshotFidelity(t, db, noteId);
  const beforeInfo = await getInfo(t, db);
  assertEqual(beforeInfo.schemaVersion, 1, 'precondition: schema v1 before fault');
  const failure = await t.err(['migrate', '--db', db, '--backup-dir', t.backupDir], { env: { YANTAI_MIGRATION_FAIL_AT: stage } });
  assertEqual(failure.error.code, 'MIGRATION_FAULT', `fault stage ${stage} error code`);
  assert(typeof failure.error.message === 'string' && failure.error.message.length > 0, 'fault must carry a message');
  const after = await snapshotFidelity(t, db, noteId);
  assertEqual(JSON.stringify(after), JSON.stringify(before), `data must be unchanged after rollback (fault stage ${stage})`);
  assertEqual(after.info.schemaVersion, 1, 'schema must remain v1 after rollback');
  const backups = backupFiles(t.backupDir);
  assertEqual(backups.length, 1, 'backup must be created before the transaction and kept after failure');
  const backupInfo = await getInfo(t, backups[0]);
  assertEqual(backupInfo.schemaVersion, 1, 'backup schema is v1');
  assertEqual(Number(backupInfo.notes), Number(before.info.notes), 'backup note count');
  const status = await migrateStatus(t, db);
  assertEqual(status.currentVersion, 1, 'migrate-status still reports v1 after rollback');
  assert(status.pending.length > 0, 'pending list still non-empty after rollback');
  t.log(`fault ${stage}: rollback verified, backup=${path.basename(backups[0])}`);
  return failure;
}

export const tests = [
  {
    id: 'migrate.status.v1-no-write',
    name: 'migrate-status 在 v1 返回待办且不写库',
    category: 'migration',
    async run(t) {
      await seedDb(t, t.dbPath);
      const before = JSON.stringify(t.snapshotDbDir());
      const infoBefore = JSON.stringify(await getInfo(t, t.dbPath));
      const status = await migrateStatus(t, t.dbPath);
      assertEqual(status.currentVersion, 1, 'currentVersion');
      assertEqual(status.targetVersion, 2, 'targetVersion');
      assert(Array.isArray(status.pending), 'pending must be an array');
      assert(status.pending.length > 0, 'pending must be non-empty on v1');
      for (const item of status.pending) {
        const readable = typeof item === 'string' ? item.length > 0 : Boolean(item && (item.label || item.message || item.description || item.name));
        assert(readable, `pending item must be readable: ${JSON.stringify(item)}`);
      }
      assertEqual(JSON.stringify(t.snapshotDbDir()), before, 'migrate-status must not write to the DB directory');
      assertEqual(JSON.stringify(await getInfo(t, t.dbPath)), infoBefore, 'migrate-status must not change info');
    },
  },
  {
    id: 'migrate.status.v2',
    name: 'migrate-status 在 v2 返回 current=2 且 pending 为空',
    category: 'migration',
    async run(t) {
      const db = await seedV2(t);
      const status = await migrateStatus(t, db);
      assertEqual(status.currentVersion, 2, 'currentVersion');
      assertEqual(status.targetVersion, 2, 'targetVersion');
      assert(Array.isArray(status.pending) && status.pending.length === 0, 'pending must be [] on v2');
    },
  },
  {
    id: 'migrate.backup.valid-v1',
    name: 'migrate 先生成带时间戳的 .sqlite 备份，备份可打开且 schema=1',
    category: 'migration',
    async run(t) {
      await seedDb(t, t.dbPath);
      const result = await migrateDb(t, t.dbPath, { backupDir: t.backupDir });
      const backups = backupFiles(t.backupDir);
      assertEqual(backups.length, 1, 'exactly one backup file');
      assertEqual(path.resolve(result.backupPath), path.resolve(backups[0]), 'result.backupPath points at the backup');
      assert(/\.sqlite$/i.test(backups[0]), 'backup extension must be .sqlite');
      assert(/\d{6,}/.test(path.basename(backups[0])), 'backup filename must contain a timestamp');
      const status = await migrateStatus(t, backups[0]);
      assertEqual(status.currentVersion, 1, 'backup schema_version must be 1');
      const info = await getInfo(t, backups[0]);
      assertEqual(Number(info.notes), 120, 'backup note count');
      assertEqual(Number(info.tags), 18, 'backup tag count');
      assertEqual(Number(info.attachments), 30, 'backup attachment count');
      assert((await getNote(t, backups[0], 1)).title === '离线知识库设计', 'backup retains canonical note content');
    },
  },
  {
    id: 'migrate.success-and-tags',
    name: 'migrate 返回 from/to/applied/items，旧扁平标签迁为根级',
    category: 'migration',
    async run(t) {
      await seedDb(t, t.dbPath);
      const result = await migrateDb(t, t.dbPath, { backupDir: t.backupDir });
      assertEqual(result.from, 1, 'result.from');
      assertEqual(result.to, 2, 'result.to');
      assertEqual(result.applied, true, 'result.applied');
      assert(Array.isArray(result.items), 'result.items must be an array');
      assert(result.items.length > 0, 'result.items should list migration steps');
      assert(typeof result.backupPath === 'string' && fs.existsSync(result.backupPath), 'backupPath exists');
      const info = await getInfo(t, t.dbPath);
      assertEqual(info.schemaVersion, 2, 'schemaVersion after migrate');
      assertEqual(Number(info.notes), 120, 'notes unchanged');
      assertEqual(Number(info.tags), 18, 'tags unchanged');
      assertEqual(Number(info.attachments), 30, 'attachments unchanged');
      assertEqual(Number(info.notebooks), 3, 'notebooks unchanged');
      const tags = await listTags(t, t.dbPath);
      assertEqual(tags.length, 18, '18 tags after migration');
      for (const tag of tags) {
        assertEqual(tag.parentId, null, `tag ${tag.id} parentId`);
        assertEqual(tag.depth, 0, `tag ${tag.id} depth`);
        assertEqual(tag.path, tag.name, `tag ${tag.id} path`);
      }
      assertEqual(tags.find((x) => Number(x.id) === 1).name, '技术', 'tag 1 name');
      const status = await migrateStatus(t, t.dbPath);
      assertEqual(status.currentVersion, 2, 'migrate-status current');
      assertEqual(status.pending.length, 0, 'migrate-status pending empty');
    },
  },
  {
    id: 'migrate.data-preserved',
    name: '迁移保留旧笔记 id/时间/标题/正文/笔记本、标签配对与附件内容',
    category: 'migration',
    async run(t) {
      const db = t.dbPath;
      const fx = await seedWithFidelityFixture(t, db);
      const before = await snapshotFidelity(t, db, fx.noteId);
      await migrateDb(t, db, { backupDir: t.backupDir });
      const after = await snapshotFidelity(t, db, fx.noteId);
      assertEqual(after.info.schemaVersion, 2, 'schema bumped');
      const countFields = (info) => JSON.stringify({ notes: info.notes, tags: info.tags, attachments: info.attachments, notebooks: info.notebooks });
      assertEqual(countFields(after.info), countFields(before.info), 'counts unchanged by migration');
      assertEqual(JSON.stringify(after.note), JSON.stringify(before.note), 'custom note (id/timestamps/title/body/notebook/tags/attachment) unchanged');
      assertEqual(JSON.stringify(after.first), JSON.stringify(before.first), 'seed note 1 unchanged');
      assertEqual(JSON.stringify(after.fourth), JSON.stringify(before.fourth), 'seed note 4 literal text unchanged');
      assertEqual(JSON.stringify(after.tags), JSON.stringify(before.tags), 'tag ids/names/noteCounts and note_tags pairing unchanged');
      assertEqual(JSON.stringify(after.listIds), JSON.stringify(before.listIds), 'note list ids/order unchanged');
      assert(fs.existsSync(db), 'migrated DB exists');
      const content = await getNote(t, db, fx.noteId);
      const att = content.attachments.find((a) => Number(a.id) === fx.attId);
      assert(att, 'custom attachment still attached after migration');
      assertEqual(Buffer.from(att.dataBase64, 'base64').toString('utf8'), `迁移附件内容-${fx.suffix}`, 'attachment bytes preserved');
      assertEqual(att.name, `迁移附件名-${fx.suffix}.txt`, 'attachment original name preserved');
    },
  },
  {
    id: 'migrate.index-built',
    name: '迁移为已有笔记建立倒排索引，迁移后无需重建即可查询',
    category: 'migration',
    async run(t) {
      const db = t.dbPath;
      await seedDb(t, db);
      await migrateDb(t, db, { backupDir: t.backupDir });
      const first = await search(t, db, '知识库', { limit: 50 });
      assert(first.items ? true : Array.isArray(first), 'search must return items');
      assert(listItems(first).some((item) => Number(item.id) === 1), 'old note 1 searchable right after migration');
      const title3 = await search(t, db, '迁移演练记录', { limit: 20 });
      assert(listItems(title3).some((item) => Number(item.id) === 3), 'old note 3 title searchable');
      const title4 = await search(t, db, '高亮与转义', { limit: 20 });
      assert(listItems(title4).some((item) => Number(item.id) === 4), 'old note 4 title searchable');
      const beforeRebuild = await search(t, db, '知识库', { limit: 50 });
      await rebuildSearch(t, db);
      const afterRebuild = await search(t, db, '知识库', { limit: 50 });
      assertEqual(listItems(afterRebuild).map((x) => x.id).join(','), listItems(beforeRebuild).map((x) => x.id).join(','), 'migration-built index matches a rebuilt index');
    },
  },
  {
    id: 'migrate.idempotent',
    name: 'v2 库再次 migrate 返回 applied:false，不改数据、不新建备份',
    category: 'migration',
    async run(t) {
      const db = await seedV2(t);
      const backupsBefore = backupFiles(t.backupDir);
      const before = await snapshotFidelity(t, db, 1);
      const dirBefore = JSON.stringify(t.snapshotDbDir());
      const result = await migrateDb(t, db, { backupDir: t.backupDir });
      assertEqual(result.applied, false, 'second migrate applied');
      assertEqual(Number(result.from), 2, 'from 2');
      assertEqual(Number(result.to), 2, 'to 2');
      assertEqual(backupFiles(t.backupDir).length, backupsBefore.length, 'second migrate must not create a backup');
      assertEqual(JSON.stringify(await snapshotFidelity(t, db, 1)), JSON.stringify(before), 'second migrate must not change data');
      assertEqual(JSON.stringify(t.snapshotDbDir()), dirBefore, 'second migrate must not write the DB directory');
    },
  },
  {
    id: 'migrate.fault.before-commit',
    name: '故障注入 before-commit：抛出 MIGRATION_FAULT 并完整回滚为 v1',
    category: 'migration',
    async run(t) { await assertFaultRollback(t, 'before-commit'); },
  },
  {
    id: 'migrate.fault.after-tags',
    name: '故障注入 after-tags：抛出 MIGRATION_FAULT 并完整回滚为 v1',
    category: 'migration',
    async run(t) { await assertFaultRollback(t, 'after-tags'); },
  },
  {
    id: 'migrate.fault.after-attachments',
    name: '故障注入 after-attachments：抛出 MIGRATION_FAULT 并完整回滚为 v1',
    category: 'migration',
    async run(t) { await assertFaultRollback(t, 'after-attachments'); },
  },
  {
    id: 'migrate.fault.after-index',
    name: '故障注入 after-index：抛出 MIGRATION_FAULT 并完整回滚为 v1',
    category: 'migration',
    async run(t) { await assertFaultRollback(t, 'after-index'); },
  },
  {
    id: 'migrate.fault.recovery-rerun',
    name: '故障失败后修复条件重跑可从 v1 正常迁移，旧备份保留',
    category: 'migration',
    async run(t) {
      const db = t.dbPath;
      const fx = await seedWithFidelityFixture(t, db);
      const before = await snapshotFidelity(t, db, fx.noteId);
      const failure = await t.err(['migrate', '--db', db, '--backup-dir', t.backupDir], { env: { YANTAI_MIGRATION_FAIL_AT: 'after-index' } });
      assertEqual(failure.error.code, 'MIGRATION_FAULT', 'fault code');
      assertEqual(backupFiles(t.backupDir).length, 1, 'first backup kept');
      assertEqual((await getInfo(t, db)).schemaVersion, 1, 'still v1 after failure');
      const retry = await migrateDb(t, db, { backupDir: t.backupDir });
      assertEqual(retry.applied, true, 'retry applied');
      assertEqual(Number(retry.from), 1, 'retry from 1');
      assertEqual(Number(retry.to), 2, 'retry to 2');
      assertEqual(backupFiles(t.backupDir).length, 2, 'retry creates a second backup and keeps the first');
      const after = await snapshotFidelity(t, db, fx.noteId);
      assertEqual(after.info.schemaVersion, 2, 'retry reaches v2');
      assertEqual(JSON.stringify(after.note), JSON.stringify(before.note), 'retry preserves custom note data');
      assertEqual(JSON.stringify(after.tags), JSON.stringify(before.tags), 'retry preserves tags and pairings');
      assertEqual(JSON.stringify(after.info), JSON.stringify({ ...before.info, schemaVersion: 2 }), 'retry preserves counts');
    },
  },
  {
    id: 'migrate.fault.message-and-backup',
    name: '失败错误信息包含恢复说明与备份位置，备份可正常打开',
    category: 'migration',
    async run(t) {
      const db = t.dbPath;
      await seedDb(t, db);
      const failure = await t.err(['migrate', '--db', db, '--backup-dir', t.backupDir], { env: { YANTAI_MIGRATION_FAIL_AT: 'after-tags' } });
      assertEqual(failure.error.code, 'MIGRATION_FAULT', 'fault code');
      const backups = backupFiles(t.backupDir);
      assertEqual(backups.length, 1, 'backup exists after failure');
      const basename = path.basename(backups[0]);
      const blob = `${failure.error.message} ${JSON.stringify(failure.error)}`;
      assert(blob.includes(basename) || blob.includes(t.backupDir), `error must state the backup location (${basename}), got: ${truncate(blob, 500)}`);
      assert(/恢复|还原|restore|修复|备份/i.test(blob), `error must give actionable restore guidance, got: ${truncate(blob, 500)}`);
      const backupStatus = await migrateStatus(t, backups[0]);
      assertEqual(backupStatus.currentVersion, 1, 'backup is a valid v1 database');
      assert(backupStatus.pending.length > 0, 'backup pending list readable');
      assertEqual((await getInfo(t, db)).schemaVersion, 1, 'live DB still v1');
    },
  },
  {
    id: 'migrate.samples.all',
    name: 'seed-samples 的 6 份不同种子 v1 旧库都能迁移并保真',
    category: 'migration',
    serial: true,
    async run(t) {
      const dir = path.join(t.workDir, 'samples');
      const data = await t.ok(['seed-samples', '--dir', dir, '--count', '6']);
      assertEqual(data.samples.length, 6, 'six samples');
      for (let i = 0; i < data.samples.length; i++) {
        let file = data.samples[i].path;
        if (!fs.existsSync(file)) {
          const alt = path.resolve(t.run.workspaceDir, file);
          if (fs.existsSync(alt)) file = alt;
        }
        assert(fs.existsSync(file), `sample file exists: ${file}`);
        if (fs.statSync(file).isDirectory()) {
          file = path.join(file, fs.readdirSync(file).find((f) => f.endsWith('.sqlite')));
        }
        const beforeInfo = await getInfo(t, file);
        assertEqual(beforeInfo.schemaVersion, 1, `sample ${i} starts at v1`);
        assert(Number(beforeInfo.notes) >= 20, `sample ${i} has at least 20 notes`);
        const beforeNote1 = noteCore(await getNote(t, file, 1));
        const beforeIds = listItems(await listNotes(t, file, { limit: 500, offset: 0 })).map((x) => Number(x.id));
        const backupDir = path.join(t.backupDir, `sample-${i}`);
        const result = await migrateDb(t, file, { backupDir });
        assertEqual(result.applied, true, `sample ${i} migrate applied`);
        const afterInfo = await getInfo(t, file);
        assertEqual(afterInfo.schemaVersion, 2, `sample ${i} reaches v2`);
        assertEqual(Number(afterInfo.notes), Number(beforeInfo.notes), `sample ${i} note count preserved`);
        assertEqual(Number(afterInfo.tags), Number(beforeInfo.tags), `sample ${i} tag count preserved`);
        assertEqual(Number(afterInfo.attachments), Number(beforeInfo.attachments), `sample ${i} attachment count preserved`);
        assertEqual(JSON.stringify(noteCore(await getNote(t, file, 1))), JSON.stringify(beforeNote1), `sample ${i} note 1 preserved`);
        assertEqual(listItems(await listNotes(t, file, { limit: 500, offset: 0 })).map((x) => Number(x.id)).join(','), beforeIds.join(','), `sample ${i} note ids/order preserved`);
        const tags = await listTags(t, file);
        assert(tags.every((tag) => tag.parentId === null && tag.depth === 0 && tag.path === tag.name), `sample ${i} tags migrated as roots`);
        const task = await search(t, file, beforeNote1.title, { limit: 20 });
        assert(listItems(task).some((item) => Number(item.id) === 1), `sample ${i} old note searchable after migration`);
        assertEqual(backupFiles(backupDir).length, 1, `sample ${i} backup created`);
      }
    },
  },
];

function dbPathOf(t) { return t.dbPath; }

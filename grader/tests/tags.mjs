// Change 2: hierarchical tags, move, previews and atomic bulk rename.
import { assert, assertEqual, listItems, listTotal, truncate } from '../lib/common.mjs';
import {
  seedDb, seedV2, createNote, getNote, listTags, listNotes, createTag, tagById, tagByPath, moveTag,
  previewBulk, applyBulk, setNoteTags,
} from '../lib/helpers.mjs';

function tagIdsOf(note) {
  return (note.tags ?? []).map((tag) => Number(typeof tag === 'object' ? tag.id : tag)).sort((a, b) => a - b);
}

function idsOf(data) {
  return listItems(data).map((item) => Number(item.id)).sort((a, b) => a - b);
}

function assertHasConflict(result, code, mustMatch = []) {
  assertEqual(result.applied, false, `conflicted batch must report applied:false (${code})`);
  const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
  assert(conflicts.length > 0, `expected conflicts for ${code}, got none`);
  const hit = conflicts.find((conflict) => {
    if (String(conflict.code) !== code) return false;
    return mustMatch.every(([key, value]) => String(conflict[key] ?? '').includes(String(value)) || JSON.stringify(conflict).includes(String(value)));
  });
  assert(hit, `expected a ${code} conflict matching ${JSON.stringify(mustMatch)}, got: ${truncate(JSON.stringify(conflicts), 800)}`);
  for (const conflict of conflicts) {
    assert(typeof conflict.code === 'string' && conflict.code.length > 0, 'every conflict needs a readable code');
    assert(conflict.tagId !== undefined || conflict.path !== undefined || conflict.fromPath !== undefined || conflict.toPath !== undefined, `conflict needs tagId/path detail: ${JSON.stringify(conflict)}`);
  }
  return hit;
}

function changeEntry(result, fromPath) {
  const changes = Array.isArray(result.changes) ? result.changes : [];
  const hit = changes.find((change) => change.fromPath === fromPath || change.path === fromPath);
  assert(hit, `expected a change entry for ${fromPath}, got: ${truncate(JSON.stringify(changes), 800)}`);
  return hit;
}

async function expectTagCliError(t, args, code) {
  const failure = await t.err(args);
  assertEqual(failure.error.code, code, `CLI ${args.join(' ')} error code`);
  return failure;
}

export const tests = [
  {
    id: 'tags.v1-migrated-flat',
    name: 'v1 扁平标签无损迁为根级树（depth 0、parentId 空、path=name）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const tags = await listTags(t, db);
      assertEqual(tags.length, 18, 'seed tag count after migration');
      for (const tag of tags) {
        for (const key of ['id', 'name', 'parentId', 'path', 'depth', 'noteCount']) assert(tag[key] !== undefined, `list-tags item missing ${key}`);
        assertEqual(tag.parentId, null, `tag ${tag.id} parentId`);
        assertEqual(tag.depth, 0, `tag ${tag.id} depth`);
        assertEqual(tag.path, tag.name, `tag ${tag.id} path`);
        assert(typeof tag.noteCount === 'number', `tag ${tag.id} noteCount numeric`);
      }
      assertEqual(tagById(tags, 1).name, '技术', 'tag 1 name preserved');
      assertEqual(tagById(tags, 18).name, '健康', 'tag 18 name preserved');
    },
  },
  {
    id: 'tags.create.tree-and-depth',
    name: '新建根/子标签生成 path 与 depth，最多 4 层（depth 0..3）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const d0 = await createTag(t, db, { name: '树根' });
      assertEqual(d0.parentId, null, 'root parentId');
      assertEqual(d0.path, '树根', 'root path');
      assertEqual(d0.depth, 0, 'root depth');
      const d1 = await createTag(t, db, { name: '一层', parent: d0.id });
      assertEqual(Number(d1.parentId), Number(d0.id), 'child parentId');
      assertEqual(d1.path, '树根/一层', 'child path');
      assertEqual(d1.depth, 1, 'child depth');
      const d2 = await createTag(t, db, { name: '二层', parent: d1.id });
      const d3 = await createTag(t, db, { name: '三层', parent: d2.id });
      assertEqual(d2.path, '树根/一层/二层', 'grandchild path');
      assertEqual(d2.depth, 2, 'grandchild depth');
      assertEqual(d3.path, '树根/一层/二层/三层', 'depth-3 path');
      assertEqual(d3.depth, 3, 'depth-3 depth');
      const before = await listTags(t, db);
      const tooDeep = await t.err(['create-tag', '--db', db, '--name', '四层', '--parent', String(d3.id)]);
      assertEqual(tooDeep.error.code, 'TAG_DEPTH', 'depth-4 create must be TAG_DEPTH');
      const after = await listTags(t, db);
      assertEqual(after.length, before.length, 'rejected depth-4 create must not write');
      const allPaths = after.map((tag) => tag.path);
      assertEqual(new Set(allPaths).size, allPaths.length, 'tag paths must be globally unique');
    },
  },
  {
    id: 'tags.create.validation',
    name: '标签名校验（空、斜杠、80 字符、去空白、同层唯一、父级不存在）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const before = await listTags(t, db);
      const cases = [
        [['create-tag', '--db', db, '--name', ''], ['TAG_NAME_INVALID', 'ARG_MISSING']],
        [['create-tag', '--db', db, '--name', '   '], ['TAG_NAME_INVALID', 'ARG_MISSING']],
        [['create-tag', '--db', db, '--name', 'a/b'], ['TAG_NAME_INVALID']],
        [['create-tag', '--db', db, '--name', 'x'.repeat(81)], ['TAG_NAME_INVALID']],
        [['create-tag', '--db', db, '--name', '技术'], ['TAG_EXISTS']],
        [['create-tag', '--db', db, '--name', '父不存在', '--parent', '999999'], ['TAG_NOT_FOUND']],
      ];
      for (const [args, codes] of cases) {
        const failure = await t.err(args);
        assert(codes.includes(failure.error.code), `CLI ${args.join(' ')} error code: expected one of ${codes.join('/')}, got ${failure.error.code}`);
      }
      const unchanged = await listTags(t, db);
      assertEqual(unchanged.length, before.length, 'rejected create-tag calls must not write');

      const eighty = await createTag(t, db, { name: 'y'.repeat(80) });
      assertEqual(eighty.name.length, 80, '80-char tag name is allowed');
      const trimmed = await t.ok(['create-tag', '--db', db, '--name', '  留白  ']);
      const afterTrim = await listTags(t, db);
      const white = afterTrim.find((tag) => tag.name === '留白');
      assert(white, 'tag name must be trimmed before storage');
      assertEqual(white.path, '留白', 'trimmed tag path');
      const child = await createTag(t, db, { name: '前端', parent: 1 });
      assertEqual(child.path, '技术/前端', 'same name may exist at a different level');
      const dupChild = await t.err(['create-tag', '--db', db, '--name', '前端', '--parent', '1']);
      assertEqual(dupChild.error.code, 'TAG_EXISTS', 'duplicate child name must be TAG_EXISTS');
    },
  },
  {
    id: 'tags.move.subtree-and-associations',
    name: 'move-tag 调整父级后自己与全部后代的 path/depth 一起更新，关联不丢',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const a = await createTag(t, db, { name: '移动甲' });
      const b = await createTag(t, db, { name: '移动乙', parent: a.id });
      const c = await createTag(t, db, { name: '移动丙', parent: b.id });
      const n1 = await createNote(t, db, { title: '移动关联一', body: '正文', tags: [b.id] });
      const n2 = await createNote(t, db, { title: '移动关联二', body: '正文', tags: [c.id] });
      const moved = await moveTag(t, db, b.id, 1);
      assertEqual(Number(moved.parentId), 1, 'moved tag parentId');
      assertEqual(moved.path, '技术/移动乙', 'moved tag path');
      assertEqual(moved.depth, 1, 'moved tag depth');
      let tags = await listTags(t, db);
      assertEqual(tagById(tags, b.id).path, '技术/移动乙', 'list path for moved tag');
      assertEqual(tagById(tags, c.id).path, '技术/移动乙/移动丙', 'descendant path follows move');
      assertEqual(tagById(tags, c.id).depth, 2, 'descendant depth follows move');
      assertEqual(Number(tagById(tags, c.id).parentId), Number(b.id), 'descendant parentId unchanged');
      assertEqual(JSON.stringify(tagIdsOf(await getNote(t, db, n1))), JSON.stringify([b.id]), 'note 1 tag association preserved');
      assertEqual(JSON.stringify(tagIdsOf(await getNote(t, db, n2))), JSON.stringify([c.id]), 'note 2 tag association preserved');
      assert(idsOf(await listNotes(t, db, { tag: b.id, limit: 100 })).includes(n2), 'tag filter by moved parent still includes descendant-tagged note');
      await moveTag(t, db, c.id, 'none');
      tags = await listTags(t, db);
      assertEqual(tagById(tags, c.id).path, '移动丙', 'move to none makes root path=name');
      assertEqual(tagById(tags, c.id).depth, 0, 'move to none makes depth 0');
      assertEqual(tagById(tags, c.id).parentId, null, 'move to none clears parentId');
    },
  },
  {
    id: 'tags.move.validation',
    name: 'move-tag 拒绝循环、超深、冲突、不存在的父级且不改库',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const a = await createTag(t, db, { name: '校验甲' });
      const b = await createTag(t, db, { name: '校验乙', parent: a.id });
      const c = await createTag(t, db, { name: '校验丙', parent: b.id });
      const deep0 = await createTag(t, db, { name: '深根' });
      const deep1 = await createTag(t, db, { name: '深一', parent: deep0.id });
      await createTag(t, db, { name: '深二', parent: deep1.id });
      const parent = await createTag(t, db, { name: '冲突父' });
      await createTag(t, db, { name: '校验甲', parent: parent.id });
      const before = await listTags(t, db);
      const snapshot = JSON.stringify(before.map((x) => [x.id, x.name, x.parentId, x.path, x.depth]));

      const cases = [
        [['move-tag', '--db', db, '--id', String(a.id), '--parent', String(b.id)], 'TAG_CYCLE'],
        [['move-tag', '--db', db, '--id', String(a.id), '--parent', String(c.id)], 'TAG_CYCLE'],
        [['move-tag', '--db', db, '--id', String(a.id), '--parent', String(a.id)], 'TAG_CYCLE'],
        [['move-tag', '--db', db, '--id', String(a.id), '--parent', String(deep1.id)], 'TAG_DEPTH'],
        [['move-tag', '--db', db, '--id', String(a.id), '--parent', String(parent.id)], 'TAG_EXISTS'],
        [['move-tag', '--db', db, '--id', '999999', '--parent', 'none'], 'TAG_NOT_FOUND'],
        [['move-tag', '--db', db, '--id', String(a.id), '--parent', '999999'], 'TAG_NOT_FOUND'],
      ];
      for (const [args, code] of cases) await expectTagCliError(t, args, code);
      const after = await listTags(t, db);
      const snapshotAfter = JSON.stringify(after.map((x) => [x.id, x.name, x.parentId, x.path, x.depth]));
      assertEqual(snapshotAfter, snapshot, 'all rejected move-tag calls must leave every tag untouched');
      assertEqual(after.length, before.length, 'tag count unchanged after rejected moves');
    },
  },
  {
    id: 'tags.list.consistency',
    name: 'list-tags 字段一致：path/depth/parentId 与稳定排序',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const a = await createTag(t, db, { name: '一致根' });
      const b = await createTag(t, db, { name: '一致子', parent: a.id });
      await createTag(t, db, { name: '一致孙', parent: b.id });
      const leaf = await createTag(t, db, { name: '一致叶' });
      const note = await createNote(t, db, { title: '计数学样', body: '正文', tags: [leaf.id] });
      const tags = await listTags(t, db);
      const byId = new Map(tags.map((tag) => [Number(tag.id), tag]));
      for (const tag of tags) {
        for (const key of ['id', 'name', 'parentId', 'path', 'depth', 'noteCount']) assert(tag[key] !== undefined, `tag ${tag.id} missing ${key}`);
        assert(typeof tag.name === 'string' && tag.name.length > 0 && tag.name.length <= 80, `tag ${tag.id} name constraints`);
        assert(!tag.name.includes('/'), `tag ${tag.id} name must not include slash`);
        assert(tag.name === tag.name.trim(), `tag ${tag.id} name must be trimmed`);
        if (tag.parentId === null) {
          assertEqual(tag.depth, 0, `root tag ${tag.id} depth`);
          assertEqual(tag.path, tag.name, `root tag ${tag.id} path`);
        } else {
          const parent = byId.get(Number(tag.parentId));
          assert(parent, `tag ${tag.id} parent ${tag.parentId} must exist`);
          assertEqual(tag.path, `${parent.path}/${tag.name}`, `tag ${tag.id} path = parent.path/name`);
          assertEqual(tag.depth, parent.depth + 1, `tag ${tag.id} depth = parent.depth+1`);
        }
        assert(tag.depth >= 0 && tag.depth <= 3, `tag ${tag.id} depth within 0..3`);
      }
      const paths = tags.map((tag) => tag.path);
      assertEqual(new Set(paths).size, paths.length, 'paths must be unique');
      const leafTag = tagById(tags, leaf.id);
      assertEqual(leafTag.noteCount, 1, 'leaf noteCount equals tagged notes');
      assertEqual(listTotal(await listNotes(t, db, { tag: leaf.id, limit: 50 }), 0), 1, 'tag filter total equals leaf noteCount');
      const again = await listTags(t, db);
      assertEqual(again.map((x) => x.id).join(','), tags.map((x) => x.id).join(','), 'list-tags order stable');
    },
  },
  {
    id: 'tags.preview.tags-mode',
    name: '预览（所选标签模式）统计受影响笔记数、fromPath/toPath 与冲突，且 applied:false',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const parent = await createTag(t, db, { name: '预览旧' });
      const child = await createTag(t, db, { name: '预览子', parent: parent.id });
      const n1 = await createNote(t, db, { title: '预览样本一', body: '正文', tags: [parent.id] });
      const n2 = await createNote(t, db, { title: '预览样本二', body: '正文', tags: [child.id] });
      const n3 = await createNote(t, db, { title: '预览样本三', body: '正文', tags: [parent.id, child.id] });
      const preview = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: parent.id, newName: '预览新' }] });
      assertEqual(preview.applied, false, 'preview.applied');
      assertEqual(preview.affectedNotes, 3, 'affectedNotes counts distinct notes in the subtree');
      assert(Array.isArray(preview.noteIds), 'preview.noteIds must be an array');
      assertEqual([...new Set(preview.noteIds.map(Number))].sort((x, y) => x - y).join(','), [n1, n2, n3].sort((x, y) => x - y).join(','), 'preview.noteIds must be the distinct affected notes');
      const change = changeEntry(preview, '预览旧');
      assertEqual(change.toPath, '预览新', 'preview change toPath');
      assertEqual(changeEntry(preview, '预览旧/预览子').toPath, '预览新/预览子', 'preview lists descendant toPath');
      assert(Array.isArray(preview.conflicts) && preview.conflicts.length === 0, 'valid preview must report no conflicts');
      const again = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: parent.id, newName: '预览新' }] });
      assertEqual(JSON.stringify(again), JSON.stringify(preview), 'preview must be deterministic and side-effect free');
      const tags = await listTags(t, db);
      assertEqual(tagById(tags, parent.id).path, '预览旧', 'preview must not rename the tag');
      assertEqual(tagById(tags, child.id).path, '预览旧/预览子', 'preview must not touch descendants');
    },
  },
  {
    id: 'tags.preview.path-mode',
    name: '预览（路径前缀模式）解析 fromPath 并列出后代变化与 TAG_NOT_FOUND',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const parent = await createTag(t, db, { name: '路径旧' });
      const child = await createTag(t, db, { name: '路径子', parent: parent.id });
      const grand = await createTag(t, db, { name: '路径孙', parent: child.id });
      const n1 = await createNote(t, db, { title: '路径样本一', body: '正文', tags: [child.id] });
      const n2 = await createNote(t, db, { title: '路径样本二', body: '正文', tags: [grand.id] });
      const preview = await previewBulk(t, db, { mode: 'path', fromPath: '路径旧/路径子', newName: '路径新' });
      assertEqual(preview.applied, false, 'path preview applied');
      assertEqual(preview.affectedNotes, 2, 'path preview affectedNotes (descendant tags included)');
      const change = changeEntry(preview, '路径旧/路径子');
      assertEqual(change.toPath, '路径旧/路径新', 'path preview toPath');
      assertEqual(changeEntry(preview, '路径旧/路径子/路径孙').toPath, '路径旧/路径新/路径孙', 'path preview lists descendant change');
      assertEqual([...new Set(preview.noteIds.map(Number))].sort((x, y) => x - y).join(','), [n1, n2].sort((x, y) => x - y).join(','), 'path preview noteIds');
      assert(Array.isArray(preview.conflicts) && preview.conflicts.length === 0, 'valid path preview conflicts empty');
      const tags = await listTags(t, db);
      assertEqual(tagById(tags, child.id).path, '路径旧/路径子', 'preview does not rename');
      const missing = await previewBulk(t, db, { mode: 'path', fromPath: '不存在/路径', newName: '新名' });
      assertHasConflict(missing, 'TAG_NOT_FOUND', [['fromPath', '不存在'], ['path', '不存在']]);
      const invalid = await previewBulk(t, db, { mode: 'path', fromPath: '路径旧', newName: 'a/b' });
      assertHasConflict(invalid, 'TAG_NAME_INVALID');
      const existing = await createTag(t, db, { name: '已存在根' });
      const conflict = await previewBulk(t, db, { mode: 'path', fromPath: '路径旧', newName: '已存在根' });
      assertHasConflict(conflict, 'TAG_EXISTS', [['tagId', parent.id], ['path', '已存在根']]);
      assert(existing && existing.path === '已存在根', 'preview conflict setup intact');
    },
  },
  {
    id: 'tags.preview.no-write',
    name: '预览不得写库（标签、笔记、数据库文件均不变）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const parent = await createTag(t, db, { name: '只读旧' });
      const child = await createTag(t, db, { name: '只读子', parent: parent.id });
      const note = await createNote(t, db, { title: '只读样本', body: '正文', tags: [child.id] });
      const before = JSON.stringify(await listTags(t, db));
      const noteBefore = JSON.stringify(await getNote(t, db, note));
      const dirBefore = JSON.stringify(t.snapshotDbDir());
      await previewBulk(t, db, { mode: 'tags', items: [{ tagId: parent.id, newName: '只读新' }] });
      await previewBulk(t, db, { mode: 'path', fromPath: '只读旧/只读子', newName: '只读换' });
      const conflict = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: parent.id, newName: '技术' }] });
      assertHasConflict(conflict, 'TAG_EXISTS');
      assertEqual(JSON.stringify(await listTags(t, db)), before, 'preview must not change tags');
      assertEqual(JSON.stringify(await getNote(t, db, note)), noteBefore, 'preview must not change notes');
      assertEqual(JSON.stringify(t.snapshotDbDir()), dirBefore, 'preview must not modify the database file');
    },
  },
  {
    id: 'tags.bulk.tags-mode',
    name: '批量重命名（所选标签模式）在单事务内应用并同步后代路径',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const parent = await createTag(t, db, { name: '批量旧' });
      const child = await createTag(t, db, { name: '批量子', parent: parent.id });
      const n1 = await createNote(t, db, { title: '批量样本一', body: '正文', tags: [parent.id] });
      const n2 = await createNote(t, db, { title: '批量样本二', body: '正文', tags: [child.id] });
      const secondA = await createTag(t, db, { name: '多改甲' });
      const secondB = await createTag(t, db, { name: '多改乙' });
      const result = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: parent.id, newName: '批量新' }, { tagId: secondA.id, newName: '多改丙' }, { tagId: secondB.id, newName: '多改丁' }] });
      assertEqual(result.applied, true, 'apply applied');
      assertEqual(result.affectedNotes, 2, 'apply affectedNotes');
      const change = changeEntry(result, '批量旧');
      assertEqual(change.toPath, '批量新', 'apply change toPath');
      assert(Array.isArray(result.conflicts) && result.conflicts.length === 0, 'applied batch reports no conflicts');
      const tags = await listTags(t, db);
      assertEqual(tagById(tags, parent.id).path, '批量新', 'parent renamed');
      assertEqual(tagById(tags, child.id).path, '批量新/批量子', 'descendant path follows parent rename');
      assertEqual(tagById(tags, parent.id).name, '批量新', 'parent name renamed');
      assertEqual(tagById(tags, child.id).name, '批量子', 'child name unchanged');
      assertEqual(tagById(tags, secondA.id).name, '多改丙', 'multi-item rename A');
      assertEqual(tagById(tags, secondB.id).name, '多改丁', 'multi-item rename B');
      assertEqual(tagIdsOf(await getNote(t, db, n1)).join(','), String(parent.id), 'note 1 association preserved');
      assertEqual(tagIdsOf(await getNote(t, db, n2)).join(','), String(child.id), 'note 2 association preserved');
      assert(idsOf(await listNotes(t, db, { tag: child.id, limit: 50 })).includes(n2), 'old child id filter still finds note after rename');
      const changes = result.changes.map((c) => c.toPath);
      for (const path of ['批量新', '多改丙', '多改丁']) assert(changes.includes(path), `changes must include ${path}`);
    },
  },
  {
    id: 'tags.bulk.path-mode',
    name: '批量重命名（路径前缀模式）应用并更新后代与关联',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const parent = await createTag(t, db, { name: '模式旧' });
      const child = await createTag(t, db, { name: '模式子', parent: parent.id });
      const grand = await createTag(t, db, { name: '模式孙', parent: child.id });
      const note = await createNote(t, db, { title: '模式样本', body: '正文', tags: [grand.id] });
      const result = await applyBulk(t, db, { mode: 'path', fromPath: '模式旧/模式子', newName: '模式新' });
      assertEqual(result.applied, true, 'path apply applied');
      assertEqual(result.affectedNotes, 1, 'path apply affectedNotes includes grandchild note');
      assertEqual(changeEntry(result, '模式旧/模式子').toPath, '模式旧/模式新', 'path apply change toPath');
      let tags = await listTags(t, db);
      assertEqual(tagById(tags, child.id).path, '模式旧/模式新', 'child renamed by path');
      assertEqual(tagById(tags, grand.id).path, '模式旧/模式新/模式孙', 'grandchild follows');
      assertEqual(tagById(tags, parent.id).path, '模式旧', 'unselected parent unchanged');
      assertEqual(JSON.stringify(tagIdsOf(await getNote(t, db, note))), JSON.stringify([grand.id]), 'association preserved in path mode');
      const rootRename = await applyBulk(t, db, { mode: 'path', fromPath: '模式旧', newName: '模式根新' });
      assertEqual(rootRename.applied, true, 'root path rename applied');
      tags = await listTags(t, db);
      assertEqual(tagById(tags, parent.id).path, '模式根新', 'root renamed');
      assertEqual(tagById(tags, child.id).path, '模式根新/模式新', 'child follows root rename');
      assertEqual(tagById(tags, grand.id).path, '模式根新/模式新/模式孙', 'grandchild follows root rename');
    },
  },
  {
    id: 'tags.bulk.ancestor-descendant',
    name: '同时选中祖先与后代时最终路径一起重算（两种输入顺序）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const rootA = await createTag(t, db, { name: '祖旧' });
      const childA = await createTag(t, db, { name: '子旧', parent: rootA.id });
      const grandA = await createTag(t, db, { name: '孙旧', parent: childA.id });
      const noteA = await createNote(t, db, { title: '祖孙样本一', body: '正文', tags: [grandA.id] });
      // descendants listed before the ancestor
      const resultA = await applyBulk(t, db, {
        mode: 'tags',
        items: [{ tagId: childA.id, newName: '子新' }, { tagId: rootA.id, newName: '祖新' }],
      });
      assertEqual(resultA.applied, true, 'ancestor+descendant batch applied');
      assertEqual(changeEntry(resultA, '祖旧/子旧').toPath, '祖新/子新', 'descendant toPath must use the final ancestor path');
      assertEqual(changeEntry(resultA, '祖旧').toPath, '祖新', 'ancestor toPath');
      let tags = await listTags(t, db);
      assertEqual(tagById(tags, rootA.id).path, '祖新', 'ancestor final path');
      assertEqual(tagById(tags, childA.id).path, '祖新/子新', 'child final path');
      assertEqual(tagById(tags, grandA.id).path, '祖新/子新/孙旧', 'grandchild final path (not selected)');
      assertEqual(JSON.stringify(tagIdsOf(await getNote(t, db, noteA))), JSON.stringify([grandA.id]), 'association preserved');

      const rootB = await createTag(t, db, { name: '乙根旧' });
      const childB = await createTag(t, db, { name: '乙子旧', parent: rootB.id });
      // ancestor listed before the descendant
      const resultB = await applyBulk(t, db, {
        mode: 'tags',
        items: [{ tagId: rootB.id, newName: '乙根新' }, { tagId: childB.id, newName: '乙子新' }],
      });
      assertEqual(resultB.applied, true, 'ancestor-first batch applied');
      tags = await listTags(t, db);
      assertEqual(tagById(tags, rootB.id).path, '乙根新', 'ancestor-first root path');
      assertEqual(tagById(tags, childB.id).path, '乙根新/乙子新', 'ancestor-first child path');
      assertEqual(changeEntry(resultB, '乙根旧/乙子旧').toPath, '乙根新/乙子新', 'ancestor-first child toPath');
    },
  },
  {
    id: 'tags.bulk.swap',
    name: '交换两个同级标签名称在最终无重名时可通过',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const a = await createTag(t, db, { name: '交换甲' });
      const b = await createTag(t, db, { name: '交换乙' });
      const parent = await createTag(t, db, { name: '交换父' });
      const c1 = await createTag(t, db, { name: '交换子一', parent: parent.id });
      const c2 = await createTag(t, db, { name: '交换子二', parent: parent.id });
      const result = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: a.id, newName: '交换乙' }, { tagId: b.id, newName: '交换甲' }] });
      assertEqual(result.applied, true, 'root swap applied');
      assert(Array.isArray(result.conflicts) && result.conflicts.length === 0, 'swap has no conflicts');
      let tags = await listTags(t, db);
      assertEqual(tagById(tags, a.id).name, '交换乙', 'root swap A name');
      assertEqual(tagById(tags, b.id).name, '交换甲', 'root swap B name');
      assertEqual(tagById(tags, a.id).path, '交换乙', 'root swap A path');
      assertEqual(tagById(tags, b.id).path, '交换甲', 'root swap B path');
      const childSwap = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: c1.id, newName: '交换子二' }, { tagId: c2.id, newName: '交换子一' }] });
      assertEqual(childSwap.applied, true, 'same-level child swap applied');
      tags = await listTags(t, db);
      assertEqual(tagById(tags, c1.id).path, '交换父/交换子二', 'child swap C1 path');
      assertEqual(tagById(tags, c2.id).path, '交换父/交换子一', 'child swap C2 path');
    },
  },
  {
    id: 'tags.bulk.conflicts-and-atomic',
    name: '批量重命名冲突（最终重名/已有/非法/不存在）整批不改并列冲突',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const a = await createTag(t, db, { name: '冲突甲' });
      const b = await createTag(t, db, { name: '冲突乙' });
      const existing = await createTag(t, db, { name: '冲突丙' });
      const targetRoot = await createTag(t, db, { name: '已有父' });
      const targetChild = await createTag(t, db, { name: '已有子', parent: targetRoot.id });
      const srcRoot = await createTag(t, db, { name: '来源父' });
      const srcChild = await createTag(t, db, { name: '来源子', parent: srcRoot.id });
      const note = await createNote(t, db, { title: '冲突样本', body: '正文', tags: [srcChild.id] });
      const before = JSON.stringify((await listTags(t, db)).map((x) => [x.id, x.name, x.parentId, x.path, x.depth]));
      const noteBefore = JSON.stringify(await getNote(t, db, note));

      const duplicateFinal = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: a.id, newName: '冲突丁' }, { tagId: b.id, newName: '冲突丁' }] });
      assertHasConflict(duplicateFinal, 'TAG_EXISTS');
      const existingName = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: a.id, newName: '冲突丙' }] });
      assertHasConflict(existingName, 'TAG_EXISTS');
      const invalidName = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: a.id, newName: 'bad/name' }] });
      assertHasConflict(invalidName, 'TAG_NAME_INVALID');
      const emptyName = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: a.id, newName: '' }] });
      assertHasConflict(emptyName, 'TAG_NAME_INVALID');
      const missingTag = await applyBulk(t, db, { mode: 'tags', items: [{ tagId: 999999, newName: '不存在标签' }] });
      assertHasConflict(missingTag, 'TAG_NOT_FOUND');
      const atomicHierarchy = await applyBulk(t, db, {
        mode: 'tags',
        items: [
          { tagId: srcRoot.id, newName: '已有父' },
          { tagId: srcChild.id, newName: '已有子' },
        ],
      });
      assertHasConflict(atomicHierarchy, 'TAG_EXISTS');
      const missingPath = await applyBulk(t, db, { mode: 'path', fromPath: '无此路径', newName: '新名' });
      assertHasConflict(missingPath, 'TAG_NOT_FOUND');
      const pathDuplicate = await applyBulk(t, db, { mode: 'path', fromPath: '冲突甲', newName: '冲突丙' });
      assertHasConflict(pathDuplicate, 'TAG_EXISTS');

      const after = JSON.stringify((await listTags(t, db)).map((x) => [x.id, x.name, x.parentId, x.path, x.depth]));
      assertEqual(after, before, 'every conflicted batch must leave all tags unchanged');
      assertEqual(JSON.stringify(await getNote(t, db, note)), noteBefore, 'conflicted batches must not change notes');
      assert(srcChild && targetChild && existing, 'setup tags present');
    },
  },
  {
    id: 'tags.bulk.affected-notes-distinct',
    name: 'affectedNotes/noteIds 按 distinct 笔记计数（含全部后代）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const root = await createTag(t, db, { name: '统计根' });
      const child = await createTag(t, db, { name: '统计子', parent: root.id });
      const grand = await createTag(t, db, { name: '统计孙', parent: child.id });
      const other = await createTag(t, db, { name: '统计无关' });
      const n1 = await createNote(t, db, { title: '统计样本一', body: '正文', tags: [root.id] });
      const n2 = await createNote(t, db, { title: '统计样本二', body: '正文', tags: [child.id] });
      const n3 = await createNote(t, db, { title: '统计样本三', body: '正文', tags: [root.id, child.id, grand.id] });
      const n4 = await createNote(t, db, { title: '统计样本四', body: '正文', tags: [grand.id] });
      await createNote(t, db, { title: '统计样本五', body: '正文', tags: [other.id] });
      const preview = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: root.id, newName: '统计新根' }] });
      assertEqual(preview.applied, false, 'preview applied');
      assertEqual(preview.affectedNotes, 4, 'affectedNotes counts distinct notes only');
      assertEqual([...new Set(preview.noteIds.map(Number))].sort((x, y) => x - y).join(','), [n1, n2, n3, n4].sort((x, y) => x - y).join(','), 'noteIds must be exactly the four distinct affected notes');
      assertEqual(new Set(preview.noteIds.map(Number)).size, preview.affectedNotes, 'noteIds distinct count matches affectedNotes');
      const childPreview = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: child.id, newName: '统计新子' }] });
      assertEqual(childPreview.affectedNotes, 3, 'child preview includes grandchild-tagged notes');
      assertEqual([...new Set(childPreview.noteIds.map(Number))].sort((x, y) => x - y).join(','), [n2, n3, n4].sort((x, y) => x - y).join(','), 'child preview noteIds');
    },
  },
  {
    id: 'tags.filter.descendants-notes',
    name: '按标签筛选笔记包含全部后代（list-notes --tag）',
    category: 'tags',
    async run(t) {
      const db = await seedV2(t);
      const root = await createTag(t, db, { name: '筛选根' });
      const child = await createTag(t, db, { name: '筛选子', parent: root.id });
      const grand = await createTag(t, db, { name: '筛选孙', parent: child.id });
      const n1 = await createNote(t, db, { notebook: 1, title: '筛选样本一', body: '正文', tags: [root.id] });
      const n2 = await createNote(t, db, { notebook: 1, title: '筛选样本二', body: '正文', tags: [child.id] });
      const n3 = await createNote(t, db, { notebook: 2, title: '筛选样本三', body: '正文', tags: [grand.id] });
      const byRoot = await listNotes(t, db, { tag: root.id, limit: 50 });
      assertEqual(idsOf(byRoot).join(','), [n1, n2, n3].sort((x, y) => x - y).join(','), 'root tag filter includes all descendants');
      assertEqual(listTotal(byRoot, 0), 3, 'root tag total');
      const byChild = await listNotes(t, db, { tag: child.id, limit: 50 });
      assertEqual(idsOf(byChild).join(','), [n2, n3].sort((x, y) => x - y).join(','), 'child tag filter includes grandchild');
      const byGrand = await listNotes(t, db, { tag: grand.id, limit: 50 });
      assertEqual(idsOf(byGrand).join(','), String(n3), 'leaf tag filter');
      const combined = await listNotes(t, db, { tag: root.id, notebook: 1, limit: 50 });
      assertEqual(idsOf(combined).join(','), [n1, n2].sort((x, y) => x - y).join(','), 'tag + notebook filter combined');
    },
  },
];

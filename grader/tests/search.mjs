// Change 1: persistent inverted index, tokenisation, AND, ranking, filters, pagination, sync, rebuild.
import { assert, assertEqual, listItems, listTotal } from '../lib/common.mjs';
import {
  seedDb, migrateDb, seedV2, getInfo, getNote, createNote, updateNote, deleteNote, setNoteTags, listNotes,
  listTags, createTag, search, rebuildSearch, previewBulk, applyBulk, scoreOrderIssues, exportZip, moveTag,
} from '../lib/helpers.mjs';

const rnd = () => Math.random().toString(36).slice(2, 8);
const idsOf = (data) => listItems(data).map((item) => Number(item.id));
function assertSameSet(actual, expected, msg) {
  const a = [...new Set(actual)].map(Number).sort((x, y) => x - y).join(',');
  const b = [...new Set(expected)].map(Number).sort((x, y) => x - y).join(',');
  assertEqual(a, b, msg);
}

export const tests = [
  {
    id: 'search.empty-query-legacy',
    name: '空 query 复用旧列表形态与排序，分页 total/hasMore 正确',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const list0 = await listNotes(t, db, { limit: 20, offset: 0 });
      const res0 = await search(t, db, '', { limit: 20, offset: 0 });
      assertEqual(idsOf(res0).join(','), idsOf(list0).join(','), 'empty-query search ids must match list-notes');
      assertEqual(res0.total, 120, 'empty-query total');
      assertEqual(res0.limit, 20, 'limit echo');
      assertEqual(res0.offset, 0, 'offset echo');
      assertEqual(res0.hasMore, true, 'hasMore on first page');
      const items0 = listItems(res0);
      assertEqual(items0.length, 20, 'empty-query page length');
      assert(items0.every((item) => item.score === 0), 'empty query items must carry score 0');
      const issues = scoreOrderIssues(items0, { legacy: true });
      assertEqual(issues.length, 0, `empty-query legacy ordering issues: ${issues.join('; ')}`);
      const res5 = await search(t, db, '', { limit: 20, offset: 110 });
      assertEqual(listItems(res5).length, 10, 'last page length');
      assertEqual(res5.hasMore, false, 'hasMore on last page');
      assertEqual(res5.total, 120, 'last page total');
      const overlap = idsOf(res0).filter((id) => idsOf(res5).includes(id));
      assertEqual(overlap.length, 0, 'offset pages must not overlap');
    },
  },
  {
    id: 'search.whitespace-query-legacy',
    name: '只含空白的 query 与空 query 完全一致',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const empty = await search(t, db, '', { limit: 20 });
      const blank = await search(t, db, '   \t  ', { limit: 20 });
      assertEqual(idsOf(blank).join(','), idsOf(empty).join(','), 'whitespace query ids');
      assertEqual(blank.total, empty.total, 'whitespace query total');
      assertEqual(blank.limit, empty.limit, 'whitespace query limit echo');
      assertEqual(blank.offset, empty.offset, 'whitespace query offset echo');
      assertEqual(blank.hasMore, empty.hasMore, 'whitespace query hasMore');
      assertEqual(JSON.stringify(listItems(blank)), JSON.stringify(listItems(empty)), 'whitespace query items must equal empty query items');
      assert(listItems(blank).every((item) => item.score === 0), 'whitespace query scores must be 0');
    },
  },
  {
    id: 'search.response-shape',
    name: 'search 响应字段、score、matchedFields 与 snippet 约定',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const res = await search(t, db, '知识库', { limit: 20 });
      for (const key of ['items', 'total', 'limit', 'offset', 'hasMore']) assert(res[key] !== undefined, `search response missing ${key}`);
      const items = listItems(res);
      const hit = items.find((item) => Number(item.id) === 1);
      assert(hit, 'seed note 1 must match 知识库');
      for (const key of ['id', 'notebookId', 'notebookName', 'title', 'snippet', 'updatedAt', 'tags', 'score', 'matchedFields']) {
        assert(hit[key] !== undefined && hit[key] !== null, `search item missing ${key}`);
      }
      assert(typeof hit.snippet === 'string' && hit.snippet.length > 0, 'snippet must be a non-empty string');
      assert(Array.isArray(hit.tags), 'tags must be an array');
      assert(Array.isArray(hit.matchedFields) && hit.matchedFields.length > 0, 'matchedFields must be a non-empty array for a hit');
      assert(typeof hit.score === 'number' && hit.score > 0, 'non-empty query hit score must be > 0');
      assert(String(hit.notebookName).length > 0, 'notebookName must be populated');
      const scores = items.map((item) => item.score);
      assert(scores.every((s) => typeof s === 'number'), 'every score must be numeric');
      const issues = scoreOrderIssues(items, { legacy: false });
      assertEqual(issues.length, 0, `ranking order issues: ${issues.join('; ')}`);
    },
  },
  {
    id: 'search.tokenize.cjk-bigram',
    name: '中文连续片段切成相邻双字词，单字保留，标点忽略',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const hit1 = await search(t, db, '知识库', { limit: 20 });
      assert(idsOf(hit1).includes(1), 'seed note 1 must match 知识库 by bigrams');
      const split = await createNote(t, db, { title: '知识 库', body: '空白样例' });
      const nonContig = await search(t, db, '知识库', { limit: 50 });
      assert(!idsOf(nonContig).includes(split), '知识 库 (separate runs) must not match query 知识库 (needs 知识 + 识库)');
      const single = await createNote(t, db, { title: '独立 库 房', body: '单字样例' });
      const singleRes = await search(t, db, '库', { limit: 50 });
      assert(idsOf(singleRes).includes(single), 'single CJK character query must match a length-1 run');
      const punct = await search(t, db, '知识库！！', { limit: 20 });
      assertEqual(idsOf(punct).join(','), idsOf(hit1).join(','), 'punctuation in query must be ignored');
      // TASK §二变更一3: identical tokenisation of the query and deduplication of query terms.
      // Compare against a baseline taken on the SAME corpus state: the two note creations above
      // changed N and df, so hit1 (captured before them) is not a valid score baseline.
      const baseline = await search(t, db, '知识库', { limit: 20 });
      assertEqual(idsOf(baseline).join(','), idsOf(hit1).join(','), 'extra notes must not match 知识库');
      const dup = await search(t, db, '知识库 知识库', { limit: 20 });
      assertEqual(idsOf(dup).join(','), idsOf(baseline).join(','), 'duplicated query terms must not change result ids/order');
      assertEqual(listItems(dup).map((i) => i.score).join(','), listItems(baseline).map((i) => i.score).join(','), 'duplicated query terms must be deduplicated before scoring');
      const splitQuery = await search(t, db, '知识 知识库', { limit: 20 });
      assertEqual(idsOf(splitQuery).join(','), idsOf(baseline).join(','), 'query 知识 知识库 tokenises to the same deduplicated term set as 知识库');
      assertEqual(listItems(splitQuery).map((i) => i.score).join(','), listItems(baseline).map((i) => i.score).join(','), 'same deduplicated terms must yield the same scores');
    },
  },
  {
    id: 'search.tokenize.latin-normalize',
    name: 'NFKC、小写与拉丁/数字串切词',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const fullwidth = await createNote(t, db, { title: 'ＡＢＣ１２３混合', body: '全角样例' });
      const mixed = await createNote(t, db, { title: 'Electron 案例', body: '混排样例' });
      const a = await search(t, db, 'abc123', { limit: 20 });
      assert(idsOf(a).includes(fullwidth), 'full-width ＡＢＣ１２３ must match lower-case abc123 after NFKC');
      const b = await search(t, db, 'ELECTRON', { limit: 20 });
      assert(idsOf(b).includes(mixed), 'ELECTRON must match Electron case-insensitively');
      const c = await search(t, db, 'electron案例', { limit: 20 });
      assert(idsOf(c).includes(mixed), 'query electron案例 must tokenise into electron + 案例 and match Electron 案例');
      const d = await search(t, db, 'electron,案例', { limit: 20 });
      assert(idsOf(d).includes(mixed), 'punctuation between tokens must be ignored');
      const e = await search(t, db, 'ＡＢＣ１２３', { limit: 20 });
      assert(idsOf(e).includes(fullwidth), 'full-width query must match a full-width title');
    },
  },
  {
    id: 'search.and-semantics',
    name: '多词查询是 AND，词可分布在标题与正文',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const n1 = await createNote(t, db, { title: 'alphaZZ betaZZ', body: '无关正文一' });
      const n2 = await createNote(t, db, { title: 'alphaZZ', body: 'betaZZ' });
      const n3 = await createNote(t, db, { title: 'alphaZZ', body: '无关正文二' });
      const res = await search(t, db, 'alphaZZ betaZZ', { limit: 50 });
      const ids = idsOf(res);
      assert(ids.includes(n1), 'both words in title must match');
      assert(ids.includes(n2), 'words split across title and body must match');
      assert(!ids.includes(n3), 'missing one AND word must not match');
      assertEqual(new Set(ids).size, ids.length, 'search results must not repeat notes');
    },
  },
  {
    id: 'search.ranking.title-above-body',
    name: '标题命中相关度高于仅正文命中（同长度同词频）',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const titleHit = await createNote(t, db, { title: '量子计算 a1', body: '背景资料 b1' });
      const bodyHit = await createNote(t, db, { title: '背景资料 a1', body: '量子计算 b1' });
      const res = await search(t, db, '量子计算', { limit: 50 });
      const items = listItems(res);
      const ids = items.map((item) => Number(item.id));
      const ti = ids.indexOf(titleHit);
      const bi = ids.indexOf(bodyHit);
      assert(ti >= 0 && bi >= 0, 'both crafted notes must match 量子计算');
      assert(ti < bi, `title hit (${titleHit}) must rank above body-only hit (${bodyHit}), order: ${ids.join(',')}`);
      assert(items[ti].score > items[bi].score, 'title hit must have a strictly higher score than body-only hit');
    },
  },
  {
    id: 'search.matched-fields',
    name: 'matchedFields 区分 title / body / tag，标签字段可独立命中',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const titleId = await createNote(t, db, { title: '字段样本标题 检索词甲', body: '普通正文一' });
      const bodyId = await createNote(t, db, { title: '字段样本正文', body: '这里含有 检索词甲 的正文' });
      const tag = await createTag(t, db, { name: '检索词甲' });
      const tagId = await createNote(t, db, { title: '字段样本标签', body: '普通正文二', tags: [tag.id] });
      const res = await search(t, db, '检索词甲', { limit: 50 });
      const items = listItems(res);
      const get = (id) => items.find((item) => Number(item.id) === id);
      assert(get(titleId) && get(bodyId) && get(tagId), 'title, body and tag hits must all be returned');
      const fields = (id) => (get(id).matchedFields ?? []).map((f) => String(f).toLowerCase());
      assert(fields(titleId).some((f) => f.includes('title')), `title hit matchedFields should mention title, got ${fields(titleId)}`);
      assert(fields(bodyId).some((f) => f.includes('body')), `body hit matchedFields should mention body, got ${fields(bodyId)}`);
      assert(fields(tagId).some((f) => f.includes('tag')), `tag hit matchedFields should mention tag, got ${fields(tagId)}`);
    },
  },
  {
    id: 'search.filters.notebook-tag-descendants',
    name: '笔记本/标签筛选可叠加，标签筛选包含全部后代',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const root = await createTag(t, db, { name: '过滤根' });
      const child = await createTag(t, db, { name: '过滤子', parent: root.id });
      const body = '围栏检索词 样本';
      const a = await createNote(t, db, { notebook: 1, title: '过滤样本A', body });
      const b = await createNote(t, db, { notebook: 2, title: '过滤样本B', body });
      const c = await createNote(t, db, { notebook: 1, title: '过滤样本C', body, tags: [root.id] });
      const d = await createNote(t, db, { notebook: 1, title: '过滤样本D', body, tags: [child.id] });
      const e = await createNote(t, db, { notebook: 2, title: '过滤样本E', body, tags: [child.id] });
      const all = await search(t, db, '围栏检索词', { limit: 50 });
      assertSameSet(idsOf(all), [a, b, c, d, e], 'unfiltered query must return exactly the five samples');
      assertSameSet(idsOf(await search(t, db, '围栏检索词', { notebook: 1, limit: 50 })), [a, c, d], 'notebook 1 filter');
      assertSameSet(idsOf(await search(t, db, '围栏检索词', { notebook: 2, limit: 50 })), [b, e], 'notebook 2 filter');
      assertSameSet(idsOf(await search(t, db, '围栏检索词', { tag: root.id, limit: 50 })), [c, d, e], 'parent tag filter must include descendant tag notes');
      assertSameSet(idsOf(await search(t, db, '围栏检索词', { tag: child.id, limit: 50 })), [d, e], 'child tag filter');
      assertSameSet(idsOf(await search(t, db, '围栏检索词', { tag: root.id, notebook: 1, limit: 50 })), [c, d], 'tag + notebook combined');
      assertSameSet(idsOf(await search(t, db, '围栏检索词', { tag: child.id, notebook: 2, limit: 50 })), [e], 'child tag + notebook 2');
      const paged = await search(t, db, '围栏检索词', { tag: root.id, limit: 1, offset: 0 });
      assertEqual(paged.total, 3, 'filtered total');
      assertEqual(paged.hasMore, true, 'filtered hasMore');
      assertEqual(listItems(paged).length, 1, 'filtered page length');
      const listFiltered = await listNotes(t, db, { query: '围栏检索词', tag: root.id, limit: 50 });
      assertSameSet(idsOf(listFiltered), [c, d, e], 'list-notes --query must use the same search + tag filter');
    },
  },
  {
    id: 'search.pagination',
    name: 'search 分页 limit/offset 稳定、无重复、hasMore 与 total 正确',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const created = [];
      for (let i = 0; i < 5; i++) {
        created.push(await createNote(t, db, { title: `分页样本 ${i}`, body: `分页检索词zz 样本${i}` }));
      }
      const full = await search(t, db, '分页检索词', { limit: 20, offset: 0 });
      const fullIds = idsOf(full);
      assertEqual(full.total, 5, 'exactly five notes should match 分页检索词');
      assertSameSet(fullIds, created, 'all crafted notes must match');
      assertEqual(full.hasMore, false, 'full page hasMore');
      const p0 = await search(t, db, '分页检索词', { limit: 2, offset: 0 });
      const p1 = await search(t, db, '分页检索词', { limit: 2, offset: 2 });
      const p2 = await search(t, db, '分页检索词', { limit: 2, offset: 4 });
      assertEqual(listItems(p0).length, 2, 'page0 size');
      assertEqual(listItems(p1).length, 2, 'page1 size');
      assertEqual(listItems(p2).length, 1, 'page2 size');
      assertEqual(p0.hasMore, true, 'page0 hasMore');
      assertEqual(p1.hasMore, true, 'page1 hasMore');
      assertEqual(p2.hasMore, false, 'page2 hasMore');
      const combined = [...idsOf(p0), ...idsOf(p1), ...idsOf(p2)];
      assertEqual(combined.join(','), fullIds.join(','), 'paged ids must concatenate to the stable full ordering');
      assertEqual(new Set(combined).size, combined.length, 'paged ids must be unique');
      assertEqual([p0.total, p1.total, p2.total].join(','), '5,5,5', 'total is stable across pages');
      const clamped = await search(t, db, '分页检索词', { limit: 2, offset: 99 });
      assertEqual(listItems(clamped).length, 0, 'offset past the end returns no items');
      assertEqual(clamped.hasMore, false, 'offset past the end hasMore false');
    },
  },
  {
    id: 'search.persist-across-processes',
    name: '索引跨进程/重启持久化，无需每次重建',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const first = await search(t, db, '知识库', { limit: 50 });
      assert(idsOf(first).includes(1), 'seed note 1 must be indexed after migration');
      await getInfo(t, db);
      await listTags(t, db);
      const second = await search(t, db, '知识库', { limit: 50 });
      assertEqual(idsOf(second).join(','), idsOf(first).join(','), 'search results must survive separate processes without rebuilding');
      assertEqual([...listItems(second)].map((i) => i.score).join(','), [...listItems(first)].map((i) => i.score).join(','), 'scores must be stable across processes');
      const again = await search(t, db, '知识库', { limit: 50 });
      assertEqual(idsOf(again).join(','), idsOf(first).join(','), 'other database activity must not change this DB index');
    },
  },
  {
    id: 'search.sync.create-update-delete',
    name: '新建/改标题/改正文/删除在同一流程内同步索引',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const id = await createNote(t, db, { title: '同步最初词', body: '普通正文' });
      let res = await search(t, db, '同步最初词', { limit: 50 });
      assert(idsOf(res).includes(id), 'new note must be immediately searchable');
      await updateNote(t, db, id, { title: '同步改名词' });
      res = await search(t, db, '同步最初词', { limit: 50 });
      assert(!idsOf(res).includes(id), 'old title token must disappear from the index after rename');
      res = await search(t, db, '同步改名词', { limit: 50 });
      assert(idsOf(res).includes(id), 'new title must be searchable immediately');
      await updateNote(t, db, id, { body: '同步正文新词 内容' });
      res = await search(t, db, '同步正文新词', { limit: 50 });
      assert(idsOf(res).includes(id), 'new body must be searchable immediately');
      await updateNote(t, db, id, { title: '完全无关标题' });
      res = await search(t, db, '同步改名词', { limit: 50 });
      assert(!idsOf(res).includes(id), 'old title must be removed when superseded');
      res = await search(t, db, '同步正文新词', { limit: 50 });
      assert(idsOf(res).includes(id), 'body token survives a title-only update');
      await deleteNote(t, db, id);
      res = await search(t, db, '同步正文新词', { limit: 50 });
      assert(!idsOf(res).includes(id), 'deleted note must be removed from the index');
    },
  },
  {
    id: 'search.sync.tags',
    name: '设置标签、批量改名/移动后标签索引与查询同步',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const oldTag = await createTag(t, db, { name: '同步标签旧' });
      const newTag = await createTag(t, db, { name: '同步标签新' });
      const id = await createNote(t, db, { title: '标签同步样本', body: '纯正文内容', tags: [oldTag.id] });
      let res = await search(t, db, '同步标签旧', { limit: 50 });
      assert(idsOf(res).includes(id), 'tag name must be searchable');
      await setNoteTags(t, db, id, [newTag.id]);
      res = await search(t, db, '同步标签旧', { limit: 50 });
      assert(!idsOf(res).includes(id), 'removed tag token must leave the index');
      res = await search(t, db, '同步标签新', { limit: 50 });
      assert(idsOf(res).includes(id), 'newly set tag must be searchable');
      const preview = await previewBulk(t, db, { mode: 'tags', items: [{ tagId: newTag.id, newName: '同步标签换' }] });
      assertEqual(preview.applied, false, 'preview must not apply');
      res = await search(t, db, '同步标签新', { limit: 50 });
      assert(idsOf(res).includes(id), 'preview must not alter the tag index');
      await applyBulk(t, db, { mode: 'tags', items: [{ tagId: newTag.id, newName: '同步标签换' }] });
      res = await search(t, db, '同步标签新', { limit: 50 });
      assert(!idsOf(res).includes(id), 'old tag name must disappear from the index after bulk rename');
      res = await search(t, db, '同步标签换', { limit: 50 });
      assert(idsOf(res).includes(id), 'renamed tag must be searchable');
      const moved = await search(t, db, '同步标签换', { limit: 50 });
      assert(idsOf(moved).includes(id), 'tag association must survive bulk rename');
      const moveParent = await createTag(t, db, { name: '移动同步父' });
      await moveTag(t, db, newTag.id, moveParent.id);
      const afterMove = await search(t, db, '同步标签换', { limit: 50 });
      assert(idsOf(afterMove).includes(id), 'tag name index and note association must survive move-tag');
      const movedTag = (await listTags(t, db)).find((tag) => Number(tag.id) === Number(newTag.id));
      assertEqual(movedTag.path, '移动同步父/同步标签换', 'move-tag updates the tag path');
    },
  },
  {
    id: 'search.rebuild-idempotent',
    name: 'rebuild-search 清空重建，结果与计数幂等',
    category: 'search',
    async run(t) {
      const db = await seedV2(t);
      const before = await search(t, db, '知识库', { limit: 100, offset: 0 });
      const historyBefore = await search(t, db, '', { limit: 20, offset: 0 });
      const r1 = await rebuildSearch(t, db);
      assertEqual(typeof r1.indexed, 'number', 'rebuild-search must return numeric indexed');
      assert(r1.indexed > 0, 'indexed must be > 0');
      const after1 = await search(t, db, '知识库', { limit: 100, offset: 0 });
      assertEqual(idsOf(after1).join(','), idsOf(before).join(','), 'same query ids/order before and after rebuild');
      assertEqual(listItems(after1).map((i) => i.score).join(','), listItems(before).map((i) => i.score).join(','), 'same scores after rebuild');
      const historyAfter = await search(t, db, '', { limit: 20, offset: 0 });
      assertEqual(idsOf(historyAfter).join(','), idsOf(historyBefore).join(','), 'empty-query list unchanged by rebuild');
      const r2 = await rebuildSearch(t, db);
      assertEqual(r2.indexed, r1.indexed, 'rebuild-search indexed count must be idempotent');
      const after2 = await search(t, db, '知识库', { limit: 100, offset: 0 });
      assertEqual(idsOf(after2).join(','), idsOf(before).join(','), 'second rebuild keeps the same order');
      const nodeCount = (await getInfo(t, db)).notes;
      assertEqual(nodeCount, 120, 'rebuild must not change note count');
    },
  },
  {
    id: 'search.performance',
    name: '10,000 条笔记的建库/索引、重启查询与增量保存耗时在宽松上限内',
    category: 'search',
    serial: true,
    async run(t) {
      const db = path_db(t);
      const t0 = Date.now();
      await seedDb(t, db, { notes: 10000, tags: 18, attachments: 30, seed: 18845 });
      await migrateDb(t, db, { backupDir: t.backupDir });
      const indexMs = Date.now() - t0;
      // TASK §五: the benchmark corpus is ~200 CJK chars per note with 3 tags.
      // Seed currently exposes no shape flags, so verify the fixture before trusting the timings.
      for (const sampleId of [1, 95, 500, 9999]) {
        const sample = await getNote(t, db, sampleId);
        const cjk = (String(sample.body).match(/[\u3400-\u9fff]/g) ?? []).length;
        assert(cjk >= 160, `performance fixture note ${sampleId} must be ~200 CJK chars, got ${cjk}`);
        assertEqual((sample.tags ?? []).length, 3, `performance fixture note ${sampleId} must carry 3 tags`);
      }
      const q0 = Date.now();
      const res = await search(t, db, '数据', { limit: 20, offset: 0 });
      const queryMs = Date.now() - q0;
      assert(listItems(res).length <= 20, 'query must respect limit 20');
      assert(res.total > 0, '10k DB query 数据 should return results');
      const u0 = Date.now();
      await updateNote(t, db, 1, { body: `${(await getNote(t, db, 1)).body}\n增量保存性能测试` });
      const updateMs = Date.now() - u0;
      t.log(`performance(10000 notes): seed+migrate=${indexMs}ms query=${queryMs}ms update=${updateMs}ms`);
      // Environment-robust, deliberately loose ceilings agreed for shared hosts (not tight thresholds).
      assert(indexMs <= 40000, `seed+index build took ${indexMs}ms, budget is 40000ms`);
      assert(queryMs <= 4000, `query took ${queryMs}ms, budget is 4000ms`);
      assert(updateMs <= 4000, `incremental update took ${updateMs}ms, budget is 4000ms`);
      const after = await search(t, db, '增量保存性能测试', { limit: 20 });
      assert(idsOf(after).includes(1), 'indexed update must be visible after the timed save');
    },
  },
];

function path_db(t) { return t.dbPath; }

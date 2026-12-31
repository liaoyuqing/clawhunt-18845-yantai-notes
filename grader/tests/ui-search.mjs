// Change 1 (UI): real search result highlighting, escaping and editor fidelity in Electron.
import { assert, assertEqual, truncate, listItems } from '../lib/common.mjs';
import { seedV2, createNote, getNote, search } from '../lib/helpers.mjs';
import { fieldValue } from '../lib/electron.mjs';

const SEARCH = '[data-testid="search-input"]';
const MARK = '[data-testid="search-hit"]';
const RESULT_TITLE = '[data-testid="search-result-title"]';
const RESULT_SNIPPET = '[data-testid="search-result-snippet"]';

async function query(page, text) {
  const input = page.locator(SEARCH).first();
  await input.waitFor({ state: 'visible', timeout: 8000 });
  await input.fill(text);
  await input.press('Enter').catch(() => {});
}

async function waitResult(page, id, timeout = 15000) {
  await page.locator(`[data-testid="note-item-${id}"]`).first().waitFor({ state: 'visible', timeout });
}

async function markTexts(page, scope) {
  const selector = scope ? `${scope} ${MARK}` : MARK;
  return page.locator(selector).evaluateAll((els) => els.map((el) => ({ tag: el.tagName, text: el.textContent ?? '' })));
}

function idsOf(data) {
  return listItems(data).map((item) => Number(item.id));
}

export const tests = [
  {
    id: 'ui.search.basic-highlight',
    name: '结果卡片使用 search-result-title/snippet 与 mark[data-testid=search-hit] 高亮原始文字',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const dbNote = await getNote(t, db, 1);
      await t.withApp(async ({ page }) => {
        await query(page, '知识库');
        await waitResult(page, 1);
        const title = page.locator(`[data-testid="note-item-1"] ${RESULT_TITLE}`).first();
        const snippet = page.locator(`[data-testid="note-item-1"] ${RESULT_SNIPPET}`).first();
        await title.waitFor({ state: 'visible', timeout: 8000 });
        await snippet.waitFor({ state: 'visible', timeout: 8000 });
        const marks = await markTexts(page, `[data-testid="note-item-1"] ${RESULT_TITLE}`);
        assert(marks.length > 0, 'title must contain at least one search-hit mark');
        for (const mark of marks) {
          assertEqual(mark.tag, 'MARK', 'search-hit must be a real mark element');
          assert(['知识库', '知识', '识库'].includes(mark.text), `title mark text must be the query segment or a matched bigram, got ${JSON.stringify(mark.text)}`);
        }
        const titleText = await title.textContent();
        assertEqual(titleText, dbNote.title, 'highlighted title textContent must equal the original title');
        const snippetText = await snippet.textContent();
        assert(typeof snippetText === 'string' && snippetText.length > 0, 'snippet must not be empty');
        assert(!snippetText.includes('attachment://'), 'snippet is plain note text');
      });
    },
  },
  {
    id: 'ui.search.escape-xss',
    name: '高亮按纯文本转义，<script> 字面量不执行也不注入 DOM',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const dbNote = await getNote(t, db, 4);
      await t.withApp(async ({ page }) => {
        await query(page, 'yantaixss');
        await waitResult(page, 4);
        const snippet = page.locator(`[data-testid="note-item-4"] ${RESULT_SNIPPET}`).first();
        await snippet.waitFor({ state: 'visible', timeout: 8000 });
        const state = await page.evaluate(() => ({
          flag: window.__yantaiXss === undefined ? 'undefined' : String(window.__yantaiXss),
          scripts: document.querySelectorAll('[data-testid="search-result-snippet"] script').length,
          snippetHtml: document.querySelector('[data-testid="note-item-4"] [data-testid="search-result-snippet"]')?.innerHTML ?? '',
          snippetText: document.querySelector('[data-testid="note-item-4"] [data-testid="search-result-snippet"]')?.textContent ?? '',
        }));
        assertEqual(state.flag, 'undefined', 'injected note text must never execute (window.__yantaiXss must stay undefined)');
        assertEqual(state.scripts, 0, 'no <script> element may be created inside the snippet');
        assert(state.snippetText.includes('<script>window.__yantaiXss=1</script>'), `snippet textContent must show the literal script sample, got: ${truncate(state.snippetText, 300)}`);
        assert(state.snippetHtml.includes('&lt;script&gt;'), 'snippet HTML must escape <script> as text');
        assert(!state.snippetHtml.includes('<script>window.__yantaiXss'), 'snippet HTML must not contain raw script markup');
        const marks = await markTexts(page, `[data-testid="note-item-4"] ${RESULT_SNIPPET}`);
        assert(marks.length > 0, 'matched Latin word must be highlighted in the snippet');
        const matched = marks.find((mark) => mark.text.toLowerCase() === 'yantaixss');
        assert(matched, `a mark must wrap the original-case token yantaiXss, got ${JSON.stringify(marks.map((m) => m.text))}`);
        assertEqual(matched.text, 'yantaiXss', 'mark must preserve original text casing');
        assertEqual(matched.tag, 'MARK', 'search-hit must be a mark element');
        assert(String(dbNote.body).includes('<script>window.__yantaiXss=1</script>'), 'DB fixture sanity');
      });
    },
  },
  {
    id: 'ui.search.bigram-fallback',
    name: '查询片段未连续出现时退回高亮命中的双字词',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const id = await createNote(t, db, { title: '资料知识识库汇编', body: '零散正文内容' });
      await t.withApp(async ({ page }) => {
        await query(page, '知识库');
        await waitResult(page, id);
        const title = page.locator(`[data-testid="note-item-${id}"] ${RESULT_TITLE}`).first();
        await title.waitFor({ state: 'visible', timeout: 8000 });
        assertEqual(await title.textContent(), '资料知识识库汇编', 'title textContent must remain intact');
        const marks = await markTexts(page, `[data-testid="note-item-${id}"] ${RESULT_TITLE}`);
        assert(marks.length > 0, 'bigram fallback must produce marks');
        for (const mark of marks) {
          assert(['知识', '识库'].includes(mark.text), `fallback marks must be matched bigrams 知识/识库, got ${JSON.stringify(mark.text)}`);
          assertEqual(mark.tag, 'MARK', 'fallback marks are <mark data-testid=search-hit>');
        }
        const allSnippetText = await page.locator(`[data-testid="note-item-${id}"] ${RESULT_SNIPPET}`).first().textContent();
        assertEqual(allSnippetText, '零散正文内容', 'snippet textContent equals the stored body when title matched');
      });
    },
  },
  {
    id: 'ui.search.editor-unchanged',
    name: '高亮不改编辑区 Markdown 原文，打开笔记后 note-body 与数据库逐字符一致',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const note1 = await getNote(t, db, 1);
      const note4 = await getNote(t, db, 4);
      await t.withApp(async ({ page }) => {
        await query(page, '知识库');
        await waitResult(page, 1);
        await page.locator('[data-testid="note-item-1"]').first().click();
        await t.waitFor(async () => (await fieldValue(page, 'note-title')) === note1.title, { label: 'note 1 loaded' });
        assertEqual(await fieldValue(page, 'note-body'), note1.body, 'note-body must equal DB body after search highlighting');
        assertEqual(await fieldValue(page, 'note-title'), note1.title, 'note-title must equal DB title');
        await query(page, 'yantaixss');
        await waitResult(page, 4);
        await page.locator('[data-testid="note-item-4"]').first().click();
        await t.waitFor(async () => (await fieldValue(page, 'note-title')) === note4.title, { label: 'note 4 loaded' });
        assertEqual(await fieldValue(page, 'note-body'), note4.body, 'note-body must equal DB body for the HTML-like sample');
        assert(String(note4.body).includes('<script>window.__yantaiXss=1</script>'), 'note 4 DB body has literal script');
        assertEqual(await page.evaluate(() => window.__yantaiXss === undefined ? 'undefined' : 'set'), 'undefined', 'opening note 4 must never execute its script text');
      });
    },
  },
  {
    id: 'ui.search.empty-restores-list',
    name: '清空搜索恢复未过滤旧列表，search-hit 消失',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      const allIds = new Set(idsOf(await search(t, db, '', { limit: 500, offset: 0 })));
      const hitIds = new Set(idsOf(await search(t, db, '知识库', { limit: 500, offset: 0 })));
      await t.withApp(async ({ page }) => {
        await query(page, '知识库');
        await waitResult(page, 1);
        assert((await page.locator(MARK).count()) > 0, 'precondition: search shows marks');
        await query(page, '');
        await t.waitFor(async () => (await page.locator(MARK).count()) === 0, { timeout: 12000, label: 'all search-hit marks disappear after clearing query' });
        await t.waitFor(async () => {
          const ids = await page.locator('[data-testid^="note-item-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid').replace('note-item-', ''))));
          return ids.some((id) => !hitIds.has(id));
        }, { timeout: 12000, label: 'unfiltered list restores notes that did not match 知识库' });
        const visible = await page.locator('[data-testid^="note-item-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-testid').replace('note-item-', ''))));
        assert(visible.length > 0, 'unfiltered list must not be empty');
        assert(visible.every((id) => allIds.has(id)), 'unfiltered list must contain only notes from the full unfiltered result');
        assert(visible.some((id) => !hitIds.has(id)), 'clearing the query must bring back notes that were filtered out by 知识库');
      });
    },
  },
  {
    id: 'ui.search.nfkc-case',
    name: '查询做 NFKC 与大小写归一，高亮仍显示原始文字',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      await t.withApp(async ({ page }) => {
        await query(page, 'ELECTRON');
        await waitResult(page, 2);
        const title = page.locator(`[data-testid="note-item-2"] ${RESULT_TITLE}`).first();
        await title.waitFor({ state: 'visible', timeout: 8000 });
        assertEqual(await title.textContent(), 'Electron 菜单草稿', 'title textContent preserved under case-insensitive query');
        const marks = await markTexts(page, `[data-testid="note-item-2"] ${RESULT_TITLE}`);
        assert(marks.some((m) => m.text === 'Electron'), `original-case Electron must be wrapped by mark, got ${JSON.stringify(marks.map((m) => m.text))}`);
        await query(page, 'ＥＬＥＣＴＲＯＮ');
        await waitResult(page, 2);
        const fullMarks = await markTexts(page, `[data-testid="note-item-2"] ${RESULT_TITLE}`);
        assert(fullMarks.some((m) => m.text === 'Electron'), 'full-width query must still highlight the original Electron text');
        const snippet = await page.locator(`[data-testid="note-item-2"] ${RESULT_SNIPPET}`).first().textContent();
        assert(typeof snippet === 'string' && snippet.length > 0, 'snippet exists and is non-empty for the title hit');
      });
    },
  },
  {
    id: 'ui.search.and-query',
    name: '多词 AND 查询与无结果状态（Electron UI）',
    category: 'ui-search',
    ui: true,
    async run(t) {
      const db = await seedV2(t);
      await t.withApp(async ({ page }) => {
        await query(page, '知识库 索引');
        await waitResult(page, 1);
        const titleMarks = await markTexts(page, `[data-testid="note-item-1"] ${RESULT_TITLE}`);
        assert(titleMarks.length > 0, 'title term must be highlighted in an AND query');
        await query(page, '知识库 zz不存在词q');
        await t.waitFor(async () => !(await page.locator('[data-testid="note-item-1"]').first().isVisible().catch(() => false)), { timeout: 12000, label: 'AND query with a missing term removes note 1 from results' });
        const marksAfter = await page.locator(MARK).count();
        assertEqual(marksAfter, 0, 'no marks should remain when the AND query has no results');
        await query(page, '知识库 索引');
        await waitResult(page, 1);
      });
    },
  },
];
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Attachment, type BulkRenamePreview, type BulkRenameSpec, type CommandId, type MigrationRuntime, type NoteDetail, type NoteSummary, type Notebook, type SearchItem, type Settings, type Tag } from './api';
import { highlightSegments } from '../shared/highlight';

function decodeText(base64: string): string {
  try { const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)); return new TextDecoder().decode(bytes).slice(0, 600); } catch { return ''; }
}

function AttachmentPreview({ attachment }: { attachment: Attachment }) {
  if (!attachment.dataBase64) return <div className="attachment-fallback">附件内容较大，暂不预览</div>;
  if (attachment.mime.startsWith('image/')) return <img className="attachment-image" alt={attachment.name} src={`data:${attachment.mime};base64,${attachment.dataBase64}`} />;
  const textual = attachment.mime.startsWith('text/') || attachment.mime === 'application/json' || attachment.mime === 'text/csv';
  if (textual) return <pre className="attachment-text">{decodeText(attachment.dataBase64)}</pre>;
  return <div className="attachment-fallback">二进制附件，{attachment.byteSize} 字节</div>;
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const segments = highlightSegments(text, query);
  return <>{segments.map((segment, index) => segment.hit ? <mark key={index} data-testid="search-hit">{segment.text}</mark> : <span key={index}>{segment.text}</span>)}</>;
}

interface CommandSnapshot {
  ready: boolean; selected: NoteDetail | null; busy: boolean; searchFocused: boolean; settingsOpen: boolean;
  exportOpen: boolean; exporting: boolean; bulkOpen: boolean; moveTagId: number | null; newTagOpen: boolean; migration: MigrationRuntime;
}

const EMPTY_MIGRATION: MigrationRuntime = { ok: true, currentVersion: 0, targetVersion: 2, applied: false, backupPath: null, pending: [], error: null, restoreHint: null };

export default function App() {
  const [ready, setReady] = useState(false);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [settings, setSettings] = useState<Settings>({ theme: 'light', fontSize: 15 });
  const [migration, setMigration] = useState<MigrationRuntime>(EMPTY_MIGRATION);
  const [notes, setNotes] = useState<SearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [notebookFilter, setNotebookFilter] = useState<number | null>(null);
  const [tagFilter, setTagFilter] = useState<number | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [tagPanelOpen, setTagPanelOpen] = useState(true);
  const [selected, setSelected] = useState<NoteDetail | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<Settings>({ theme: 'light', fontSize: 15 });
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportCandidates, setExportCandidates] = useState<NoteSummary[]>([]);
  const [exportSelection, setExportSelection] = useState<Set<number>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkSelected, setBulkSelected] = useState<Set<number>>(new Set());
  const [bulkMode, setBulkMode] = useState<'tags' | 'path'>('tags');
  const [bulkNewNames, setBulkNewNames] = useState<Record<number, string>>({});
  const [bulkFromPath, setBulkFromPath] = useState('');
  const [bulkNewPathName, setBulkNewPathName] = useState('');
  const [bulkPreview, setBulkPreview] = useState<BulkRenamePreview | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [moveTagId, setMoveTagId] = useState<number | null>(null);
  const [moveParent, setMoveParent] = useState('');
  const [moveError, setMoveError] = useState('');
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagParent, setNewTagParent] = useState('');
  const [tagError, setTagError] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const runCommandRef = useRef<(id: CommandId) => void>(() => {});
  const stateRef = useRef<CommandSnapshot | null>(null);

  const modalOpen = settingsOpen || exportOpen || bulkOpen || moveTagId !== null || newTagOpen;
  const locked = !ready || modalOpen || exporting || !migration.ok;
  const commandStates: Record<CommandId, boolean> = {
    new: !locked && !searchFocused && !busy,
    save: !locked && !searchFocused && Boolean(selected) && !busy,
    focusSearch: !locked,
    export: !locked && !searchFocused && Boolean(selected),
    toggleTags: !locked && !searchFocused,
  };
  stateRef.current = { ready, selected, busy, searchFocused, settingsOpen, exportOpen, exporting, bulkOpen, moveTagId, newTagOpen, migration };

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const boot = await api().boot(); if (!alive) return;
        setNotebooks(boot.notebooks); setTags(boot.tags); setSettings(boot.settings); setSettingsDraft(boot.settings); setMigration(boot.migration); setReady(true);
      } catch (error) { if (alive) setToast(`启动失败：${(error as Error).message}`); }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void (async () => {
      try {
        const result = await api().notes.list({ query, notebookId: notebookFilter, tagId: tagFilter, limit: 200, offset: 0 });
        if (!alive) return; setNotes(result.items); setTotal(result.total);
      } catch (error) { if (alive) { setNotes([]); setTotal(0); setToast(`加载失败：${(error as Error).message}`); } }
    })();
    return () => { alive = false; };
  }, [ready, query, notebookFilter, tagFilter, reloadTick]);

  useEffect(() => {
    if (!ready) return;
    void api().commands.setEnabled(commandStates).catch(() => undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, JSON.stringify(commandStates)]);

  useEffect(() => {
    const off = api().commands.onCommand((command) => { runCommandRef.current(command as CommandId); });
    return off;
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase(); let id: CommandId | null = null;
      if (key === 'k' && !event.shiftKey) id = 'focusSearch';
      else if (key === 'n' && !event.shiftKey) id = 'new';
      else if (key === 's' && !event.shiftKey) id = 'save';
      else if (key === 'e' && !event.shiftKey) id = 'export';
      else if (key === 't' && event.shiftKey) id = 'toggleTags';
      if (!id) return;
      event.preventDefault(); event.stopPropagation();
      runCommandRef.current(id);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  const activeNotebook = useMemo(() => notebooks.find((n) => n.id === selected?.notebookId), [notebooks, selected]);

  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(''), 3800); }

  async function refreshMeta() {
    const boot = await api().boot();
    setNotebooks(boot.notebooks); setTags(boot.tags); setMigration(boot.migration);
  }

  function enabledNow(id: CommandId): boolean {
    const state = stateRef.current; if (!state || !state.ready) return false;
    const modal = state.settingsOpen || state.exportOpen || state.bulkOpen || state.moveTagId !== null || state.newTagOpen;
    if (modal || state.exporting || !state.migration.ok) return false;
    const searchIsFocused = document.activeElement === searchRef.current;
    if (searchIsFocused && id !== 'focusSearch') return false;
    if ((id === 'save' || id === 'export') && !state.selected) return false;
    if (state.busy && (id === 'new' || id === 'save' || id === 'export')) return false;
    return true;
  }

  async function openNote(id: number) {
    const note = await api().notes.get(id); if (!note) return;
    setSelected(note); setTitle(note.title); setBody(note.body); setTagIds(note.tags.map((t) => t.id));
  }

  async function createNewNote() {
    setBusy(true);
    try {
      const note = await api().notes.create({ notebookId: notebookFilter ?? notebooks[0]?.id ?? 1, title: '未命名笔记', body: '', tags: [] });
      setSelected(note); setTitle(note.title); setBody(note.body); setTagIds([]);
      setReloadTick((x) => x + 1); await refreshMeta(); notify('已新建笔记');
      window.setTimeout(() => { titleRef.current?.focus(); titleRef.current?.select(); }, 0);
    } catch (error) { notify(`新建失败：${(error as Error).message}`); } finally { setBusy(false); }
  }

  async function saveNote() {
    if (!selected) return; setBusy(true);
    try {
      const updated = await api().notes.update(selected.id, { title, body, tags: tagIds });
      setSelected(updated); setTitle(updated.title); setBody(updated.body);
      setReloadTick((x) => x + 1); await refreshMeta(); notify('已保存');
    } catch (error) { notify(`保存失败：${(error as Error).message}`); } finally { setBusy(false); }
  }

  async function deleteNote() {
    if (!selected) return;
    if (!window.confirm(`删除「${selected.title}」？此操作不可恢复。`)) return;
    setBusy(true);
    try {
      await api().notes.delete(selected.id); setSelected(null); setTitle(''); setBody(''); setTagIds([]);
      setReloadTick((x) => x + 1); await refreshMeta(); notify('已删除');
    } catch (error) { notify(`删除失败：${(error as Error).message}`); } finally { setBusy(false); }
  }

  async function exportMarkdown() {
    if (!selected) return;
    try { const result = await api().export.markdown(selected.id); if (!result.canceled) notify(`已导出 ${result.fileName ?? 'Markdown'}`); }
    catch (error) { notify(`导出失败：${(error as Error).message}`); }
  }

  async function openExportModal() {
    if (!selected) return;
    try {
      const list = await api().notes.list({ limit: 200, offset: 0 });
      setExportCandidates(list.items); setExportSelection(new Set([selected.id])); setExportOpen(true);
    } catch (error) { notify(`无法打开导出：${(error as Error).message}`); }
  }

  async function confirmExport() {
    if (exportSelection.size === 0) return;
    setExporting(true);
    try {
      const result = await api().export.zip([...exportSelection]);
      if (!result.canceled) { setExportOpen(false); notify(`已导出 ${result.fileName ?? 'ZIP'}`); }
    } catch (error) { notify(`导出失败：${(error as Error).message}`); } finally { setExporting(false); }
  }

  function toggleExportOption(id: number) {
    setExportSelection((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  async function importAttachment() {
    if (!selected) return;
    try { const result = await api().attachments.import(selected.id); if (!result.canceled) { await openNote(selected.id); notify(`已导入附件 ${result.attachment?.name ?? ''}`); } }
    catch (error) { notify(`导入失败：${(error as Error).message}`); }
  }

  async function saveSettings() {
    try { const saved = await api().settings.save(settingsDraft); setSettings(saved); setSettingsOpen(false); notify('设置已保存'); }
    catch (error) { notify(`设置失败：${(error as Error).message}`); }
  }

  function toggleBulkTag(id: number) {
    setBulkSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function openBulkModal() {
    if (bulkSelected.size === 0) return;
    const chosen = tags.filter((t) => bulkSelected.has(t.id));
    const names: Record<number, string> = {}; for (const tag of chosen) names[tag.id] = tag.name;
    setBulkNewNames(names); setBulkMode('tags'); setBulkFromPath(chosen[0]?.path ?? ''); setBulkNewPathName(chosen[0]?.name ?? '');
    setBulkPreview(null); setBulkError(''); setBulkOpen(true);
  }

  function buildBulkSpec(): BulkRenameSpec | null {
    if (bulkMode === 'path') {
      if (!bulkFromPath) return null;
      return { mode: 'path', fromPath: bulkFromPath, newName: bulkNewPathName };
    }
    const items = tags.filter((t) => bulkSelected.has(t.id)).map((t) => ({ tagId: t.id, newName: bulkNewNames[t.id] ?? t.name }));
    if (items.length === 0) return null;
    return { mode: 'tags', items };
  }

  async function previewBulk() {
    const spec = buildBulkSpec(); if (!spec) { setBulkError('请选择标签并填写新名称'); return; }
    setBulkBusy(true); setBulkError('');
    try { setBulkPreview(await api().tags.previewBulkRename(spec)); }
    catch (error) { setBulkPreview(null); setBulkError((error as Error).message); } finally { setBulkBusy(false); }
  }

  async function applyBulk() {
    const spec = buildBulkSpec(); if (!spec || !bulkPreview || bulkPreview.conflicts.length > 0) return;
    setBulkBusy(true); setBulkError('');
    try {
      const result = await api().tags.bulkRename(spec); setBulkPreview(result);
      if (result.conflicts.length === 0 && (result.applied || result.changes.length === 0)) {
        setBulkOpen(false); setBulkPreview(null); setBulkSelected(new Set()); await refreshMeta(); setReloadTick((x) => x + 1); notify('标签重命名完成');
      } else { setBulkError('提交时发现冲突，请重新预览'); }
    } catch (error) { setBulkError((error as Error).message); } finally { setBulkBusy(false); }
  }

  function openMoveModal(tag: Tag) { setMoveTagId(tag.id); setMoveParent(tag.parentId === null ? '' : String(tag.parentId)); setMoveError(''); }

  async function confirmMove() {
    if (moveTagId === null) return;
    try { await api().tags.move(moveTagId, moveParent === '' ? null : Number(moveParent)); setMoveTagId(null); await refreshMeta(); setReloadTick((x) => x + 1); notify('标签已移动'); }
    catch (error) { setMoveError((error as Error).message); }
  }

  async function createTagInline() {
    setTagError('');
    try { await api().tags.create(newTagName, newTagParent === '' ? null : Number(newTagParent)); setNewTagName(''); setNewTagOpen(false); await refreshMeta(); notify('已新建标签'); }
    catch (error) { setTagError((error as Error).message); }
  }

  async function runCommand(id: CommandId) {
    if (!enabledNow(id)) return;
    if (id === 'new') await createNewNote();
    else if (id === 'save') await saveNote();
    else if (id === 'focusSearch') { searchRef.current?.focus(); searchRef.current?.select(); }
    else if (id === 'export') await openExportModal();
    else if (id === 'toggleTags') setTagPanelOpen((open) => !open);
  }
  runCommandRef.current = (id) => { void runCommand(id); };

  const moveTag = moveTagId === null ? null : tags.find((t) => t.id === moveTagId) ?? null;
  const bulkChosen = tags.filter((t) => bulkSelected.has(t.id));

  return (
    <div className="app" data-theme={settings.theme} style={{ fontSize: settings.fontSize }}>
      <header className="topbar">
        <div className="brand"><span className="brand-mark">砚</span><div><h1>砚台</h1><p>本地优先的个人知识库</p></div></div>
        <div className="search-wrap"><span className="search-icon">⌕</span><input ref={searchRef} data-testid="search-input" aria-label="搜索笔记" placeholder="搜索标题、正文或标签…" value={query} onChange={(e) => setQuery(e.target.value)} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)} /><button className="icon-btn" aria-label="清除搜索" onClick={() => setQuery('')}>×</button></div>
        <div className="top-actions">
          <button className="btn" data-testid="toggle-tags-button" onClick={() => runCommandRef.current('toggleTags')} disabled={!commandStates.toggleTags}>{tagPanelOpen ? '隐藏标签' : '显示标签'}</button>
          <button className="btn primary" data-testid="new-note-button" onClick={() => runCommandRef.current('new')} disabled={!commandStates.new}>＋ 新建</button>
          <button className="btn" data-testid="export-button" onClick={() => runCommandRef.current('export')} disabled={!commandStates.export}>导出 ZIP</button>
          <button className="btn" data-testid="settings-button" onClick={() => { setSettingsDraft(settings); setSettingsOpen(true); }}>设置</button>
        </div>
      </header>
      {ready ? <div className={`migration-banner ${migration.ok ? 'ok' : 'error'}`} data-testid="migration-banner" data-version={migration.currentVersion}>
        {migration.ok ? <><strong>v{migration.currentVersion}</strong> 本地数据库已就绪{migration.applied ? ' · 已自动迁移并保留 v1 备份' : ''}</> : <><strong>迁移失败</strong> {migration.error} {migration.restoreHint}</>}
      </div> : null}
      <div className="shell">
        <aside className="notebooks">
          <h2>笔记本</h2>
          <select data-testid="notebook-select" aria-label="切换笔记本" value={notebookFilter ?? ''} onChange={(e) => setNotebookFilter(e.target.value ? Number(e.target.value) : null)}><option value="">全部笔记本</option>{notebooks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select>
          <div className="nav-list">{notebooks.map((n) => <button key={n.id} className={`nav-item ${notebookFilter === n.id ? 'active' : ''}`} onClick={() => setNotebookFilter(notebookFilter === n.id ? null : n.id)}><span>{n.name}</span><em>{n.noteCount}</em></button>)}</div>
          <button className="section-toggle" data-testid="toggle-tags-button-aside" onClick={() => setTagPanelOpen((open) => !open)}>{tagPanelOpen ? '收起标签' : '展开标签'}</button>
          {tagPanelOpen ? <div className="aside-section tags-panel" data-testid="tag-panel">
            <div className="section-head"><h2>标签</h2><button className="link-btn" data-testid="tag-new-toggle" onClick={() => { setNewTagOpen((open) => !open); setTagError(''); }}>＋ 新建</button></div>
            {newTagOpen ? <div className="tag-new-form"><input data-testid="tag-new-name" aria-label="新标签名" placeholder="标签名称" value={newTagName} onChange={(e) => setNewTagName(e.target.value)} /><select data-testid="tag-new-parent" aria-label="父标签" value={newTagParent} onChange={(e) => setNewTagParent(e.target.value)}><option value="">根级</option>{tags.map((t) => <option key={t.id} value={t.id}>{t.path}</option>)}</select><button className="btn primary small" data-testid="tag-new-submit" onClick={() => void createTagInline()}>添加</button>{tagError ? <span className="inline-error">{tagError}</span> : null}</div> : null}
            <div className="tag-toolbar"><button className="link-btn" data-testid="bulk-rename-open" disabled={bulkSelected.size === 0 || !migration.ok} onClick={openBulkModal}>批量重命名{bulkSelected.size ? ` (${bulkSelected.size})` : ''}</button>{tagFilter ? <button className="link-btn" data-testid="tag-filter-clear" onClick={() => setTagFilter(null)}>清除筛选</button> : null}</div>
            <div className="tag-tree">{tags.map((t) => <div key={t.id} data-testid={`tag-row-${t.id}`} className={`tag-row ${tagFilter === t.id ? 'active' : ''}`} style={{ paddingLeft: `${8 + t.depth * 14}px` }}>
              <input type="checkbox" data-testid={`tag-checkbox-${t.id}`} aria-label={`选择标签 ${t.path}`} checked={bulkSelected.has(t.id)} onChange={() => toggleBulkTag(t.id)} />
              <button className="tag-filter-btn" data-testid={`tag-filter-${t.id}`} title={t.path} onClick={() => setTagFilter((current) => current === t.id ? null : t.id)}><span className="tag-hash">#</span>{t.name}</button>
              <em>{t.noteCount}</em><button className="tag-move-btn" data-testid={`tag-move-button-${t.id}`} title={`移动 ${t.path}`} onClick={() => openMoveModal(t)}>移动</button>
            </div>)}</div>
          </div> : null}
        </aside>
        <section className="note-list-panel">
          <div className="list-head"><h2>笔记</h2><span>{total} 篇</span></div>
          <div className="note-list" data-testid="note-list">
            {notes.length === 0 ? <div className="empty">没有匹配的笔记</div> : null}
            {notes.map((n) => <article key={n.id} data-testid={`note-item-${n.id}`} className={`note-card ${selected?.id === n.id ? 'active' : ''}`} onClick={() => void openNote(n.id)}>
              <h3 data-testid="search-result-title"><Highlighted text={n.title} query={query} /></h3>
              <p data-testid="search-result-snippet"><Highlighted text={n.snippet} query={query} /></p>
              <div className="note-meta"><span>{n.notebookName}</span><span>{n.updatedAt.slice(0, 10)}</span></div>
              <div className="mini-tags">{n.tags.map((t) => <span key={t.id}>#{t.name}</span>)}</div>
            </article>)}
          </div>
        </section>
        <main className="editor-panel">
          {!selected ? <div className="editor-empty"><span>砚</span><h2>翻开一页，或写下新的想法</h2><p>所有笔记与附件都保存在本机数据库中。</p></div> : <>
            <div className="editor-head">
              <div><div className="crumbs">{activeNotebook?.name ?? '笔记'}<span> / </span>{selected.id}</div><h2>{title || '未命名笔记'}</h2></div>
              <div className="editor-actions">
                <button className="btn" data-testid="export-markdown-button" onClick={() => void exportMarkdown()} disabled={exporting}>导出 Markdown</button>
                <button className="btn" data-testid="save-button" onClick={() => runCommandRef.current('save')} disabled={!commandStates.save || busy}>保存</button>
                <button className="btn danger" data-testid="delete-note-button" onClick={() => void deleteNote()} disabled={busy || modalOpen || exporting}>删除</button>
              </div>
            </div>
            <input ref={titleRef} className="title-input" data-testid="note-title" aria-label="笔记标题" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="笔记标题" />
            <textarea className="body-input" data-testid="note-body" aria-label="笔记正文" value={body} onChange={(e) => setBody(e.target.value)} placeholder="开始书写 Markdown…" />
            <section className="editor-section"><div className="section-head"><h3>标签</h3></div><div className="tag-picks">{tags.map((t) => <label key={t.id} title={t.path} className={`tag-pick ${tagIds.includes(t.id) ? 'on' : ''}`}><input type="checkbox" data-testid={`editor-tag-${t.id}`} checked={tagIds.includes(t.id)} onChange={() => setTagIds((current) => current.includes(t.id) ? current.filter((x) => x !== t.id) : [...current, t.id])} />#{t.name}</label>)}</div></section>
            <section className="editor-section"><div className="section-head"><h3>附件</h3><button className="link-btn" data-testid="import-attachment-button" onClick={() => void importAttachment()}>＋ 导入附件</button></div>
              <div className="attachments">{selected.attachments.length === 0 ? <div className="muted">这篇笔记还没有附件</div> : selected.attachments.map((a) => <div key={a.id} className="attachment-card" data-testid={`attachment-preview-${a.id}`}><div className="attachment-head"><strong>{a.name}</strong><span>{a.byteSize} 字节</span></div><AttachmentPreview attachment={a} /></div>)}</div>
            </section>
          </>}
        </main>
      </div>
      {settingsOpen ? <div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="设置" data-testid="settings-modal"><h2>阅读设置</h2><label className="field"><span>主题</span><select data-testid="settings-theme" value={settingsDraft.theme} onChange={(e) => setSettingsDraft({ ...settingsDraft, theme: e.target.value as 'light' | 'dark' })}><option value="light">暖纸浅色</option><option value="dark">墨色深色</option></select></label><label className="field"><span>正文字号</span><input data-testid="settings-font-size" type="range" min={12} max={24} value={settingsDraft.fontSize} onChange={(e) => setSettingsDraft({ ...settingsDraft, fontSize: Number(e.target.value) })} /><b>{settingsDraft.fontSize}px</b></label><div className="modal-actions"><button className="btn" onClick={() => setSettingsOpen(false)}>取消</button><button className="btn primary" data-testid="settings-save" onClick={() => void saveSettings()}>保存设置</button></div></div></div> : null}
      {exportOpen ? <div className="modal-backdrop"><div className="modal wide" role="dialog" aria-modal="true" aria-label="导出 ZIP" data-testid="export-modal"><h2>导出 ZIP</h2><p className="modal-hint">选择要导出的笔记；附件只复制正文实际引用到的内容，缺失附件会写进 manifest.json。</p><div className="export-list">{exportCandidates.map((n) => <label key={n.id} className="export-option"><input type="checkbox" data-testid={`export-option-${n.id}`} checked={exportSelection.has(n.id)} onChange={() => toggleExportOption(n.id)} disabled={exporting} /><span>{n.title}</span><em>{n.notebookName}</em></label>)}</div><div className="modal-actions"><span className="selection-count">已选 {exportSelection.size} 篇</span><button className="btn" data-testid="export-cancel" onClick={() => { if (!exporting) setExportOpen(false); }} disabled={exporting}>取消</button><button className="btn primary" data-testid="export-confirm" onClick={() => void confirmExport()} disabled={exporting || exportSelection.size === 0}>{exporting ? '导出中…' : '导出所选'}</button></div></div></div> : null}
      {bulkOpen ? <div className="modal-backdrop"><div className="modal wide" role="dialog" aria-modal="true" aria-label="批量重命名" data-testid="bulk-rename-modal"><h2>批量重命名</h2><div className="mode-switch"><label><input type="radio" name="bulk-mode" data-testid="bulk-mode-tags" checked={bulkMode === 'tags'} onChange={() => { setBulkMode('tags'); setBulkPreview(null); setBulkError(''); }} /> 按所选标签</label><label><input type="radio" name="bulk-mode" data-testid="bulk-mode-path" checked={bulkMode === 'path'} onChange={() => { setBulkMode('path'); setBulkPreview(null); setBulkError(''); }} /> 按路径前缀</label></div>
        {bulkMode === 'tags' ? <div className="bulk-items">{bulkChosen.map((t) => <label key={t.id} className="bulk-item"><span title={t.path}>{t.path}</span><input data-testid={`bulk-new-${t.id}`} aria-label={`新名称 ${t.path}`} value={bulkNewNames[t.id] ?? t.name} onChange={(e) => { setBulkNewNames((current) => ({ ...current, [t.id]: e.target.value })); setBulkPreview(null); setBulkError(''); }} /></label>)}</div> : <div className="bulk-path-form"><label className="field"><span>原路径</span><select data-testid="bulk-from-path" value={bulkFromPath} onChange={(e) => { setBulkFromPath(e.target.value); const picked = tags.find((t) => t.path === e.target.value); setBulkNewPathName(picked?.name ?? ''); setBulkPreview(null); setBulkError(''); }}>{tags.map((t) => <option key={t.id} value={t.path}>{t.path}</option>)}</select></label><label className="field"><span>新名称</span><input data-testid="bulk-new-path-name" value={bulkNewPathName} onChange={(e) => { setBulkNewPathName(e.target.value); setBulkPreview(null); setBulkError(''); }} /></label></div>}
        <div className="bulk-summary"><span>本次将更新这些标签及其后代的路径；受影响笔记：</span><b data-testid="bulk-affected">{bulkPreview ? bulkPreview.affectedNotes : '—'} 篇</b></div>
        <div className="bulk-preview" data-testid="bulk-conflicts">{bulkPreview ? (bulkPreview.conflicts.length ? bulkPreview.conflicts.map((c, i) => <div key={i} className="conflict">{c.code}：{c.message}{c.path ? `（${c.path}）` : ''}</div>) : <div className="ok-line">无冲突（0 项）；将更改 {bulkPreview.changes.length} 个标签路径。</div>) : <span className="muted">先预览，再应用。</span>}</div>
        {bulkError ? <div className="inline-error">{bulkError}</div> : null}
        <div className="modal-actions"><button className="btn" data-testid="bulk-cancel" onClick={() => { if (!bulkBusy) setBulkOpen(false); }} disabled={bulkBusy}>取消</button><button className="btn" data-testid="bulk-preview-button" onClick={() => void previewBulk()} disabled={bulkBusy}>预览</button><button className="btn primary" data-testid="bulk-apply-button" onClick={() => void applyBulk()} disabled={bulkBusy || !bulkPreview || bulkPreview.conflicts.length > 0}>应用</button></div>
      </div></div> : null}
      {moveTagId !== null && moveTag ? <div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="移动标签" data-testid="tag-move-modal"><h2>移动标签「{moveTag.path}」</h2><label className="field"><span>新父级</span><select data-testid="tag-move-parent" value={moveParent} onChange={(e) => setMoveParent(e.target.value)}><option value="">根级</option>{tags.map((t) => { const disabled = t.id === moveTag.id || t.path.startsWith(`${moveTag.path}/`); return <option key={t.id} value={t.id} disabled={disabled}>{t.path}</option>; })}</select></label><p className="modal-hint">移动后自己与后代的路径一起更新，最多 4 层，不能移入自己的后代。</p>{moveError ? <div className="inline-error">{moveError}</div> : null}<div className="modal-actions"><button className="btn" onClick={() => setMoveTagId(null)}>取消</button><button className="btn primary" data-testid="tag-move-confirm" onClick={() => void confirmMove()}>确认移动</button></div></div></div> : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}

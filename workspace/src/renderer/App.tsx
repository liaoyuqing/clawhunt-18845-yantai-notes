import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Attachment, type NoteDetail, type NoteSummary, type Notebook, type Settings, type Tag } from './api';

function decodeText(base64: string): string {
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes).slice(0, 600);
  } catch { return ''; }
}

function AttachmentPreview({ attachment }: { attachment: Attachment }) {
  if (!attachment.dataBase64) return <div className="attachment-fallback">附件内容较大，暂不预览</div>;
  if (attachment.mime.startsWith('image/')) {
    return <img className="attachment-image" alt={attachment.name} src={`data:${attachment.mime};base64,${attachment.dataBase64}`} />;
  }
  const textual = attachment.mime.startsWith('text/') || attachment.mime === 'application/json' || attachment.mime === 'text/csv';
  if (textual) return <pre className="attachment-text">{decodeText(attachment.dataBase64)}</pre>;
  return <div className="attachment-fallback">二进制附件，{attachment.byteSize} 字节</div>;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [settings, setSettings] = useState<Settings>({ theme: 'light', fontSize: 15 });
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [notebookFilter, setNotebookFilter] = useState<number | null>(null);
  const [tagFilter, setTagFilter] = useState<number | null>(null);
  const [selected, setSelected] = useState<NoteDetail | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<Settings>({ theme: 'light', fontSize: 15 });
  const [reloadTick, setReloadTick] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const boot = await api().boot();
      if (!alive) return;
      setNotebooks(boot.notebooks); setTags(boot.tags); setSettings(boot.settings); setSettingsDraft(boot.settings); setReady(true);
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void (async () => {
      const result = await api().notes.list({ query, notebookId: notebookFilter, tagId: tagFilter, limit: 200, offset: 0 });
      if (!alive) return;
      setNotes(result.items); setTotal(result.total);
    })();
    return () => { alive = false; };
  }, [ready, query, notebookFilter, tagFilter, reloadTick]);

  const activeNotebook = useMemo(() => notebooks.find((n) => n.id === selected?.notebookId), [notebooks, selected]);

  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(''), 3600); }

  async function refreshMeta() {
    const [bookList, tagList] = await Promise.all([api().notes.list({ limit: 0 }).then(() => null), api().tags.list()]);
    const boot = await api().boot();
    setNotebooks(boot.notebooks); setTags(tagList);
  }

  async function openNote(id: number) {
    const note = await api().notes.get(id);
    if (!note) return;
    setSelected(note); setTitle(note.title); setBody(note.body); setTagIds(note.tags.map((t) => t.id));
  }

  async function saveNote() {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await api().notes.update(selected.id, { title, body, tags: tagIds });
      setSelected(updated); setTitle(updated.title); setBody(updated.body);
      setReloadTick((x) => x + 1); await refreshMeta(); notify('已保存');
    } catch (error) { notify(`保存失败：${(error as Error).message}`); } finally { setBusy(false); }
  }

  async function newNote() {
    if (busy) return;
    setBusy(true);
    try {
      const note = await api().notes.create({ notebookId: notebookFilter ?? notebooks[0]?.id ?? 1, title: '未命名笔记', body: '', tags: [] });
      await openNote(note.id); setReloadTick((x) => x + 1); await refreshMeta(); notify('已新建笔记');
      window.setTimeout(() => { titleRef.current?.focus(); titleRef.current?.select(); }, 0);
    } catch (error) { notify(`新建失败：${(error as Error).message}`); } finally { setBusy(false); }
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
    const result = await api().export.markdown(selected.id);
    if (!result.canceled) notify(`已导出 ${result.fileName ?? 'Markdown'}`);
  }

  async function importAttachment() {
    if (!selected) return;
    const result = await api().attachments.import(selected.id);
    if (!result.canceled) { await openNote(selected.id); notify(`已导入附件 ${result.attachment?.name ?? ''}`); }
  }

  async function saveSettings() {
    const saved = await api().settings.save(settingsDraft); setSettings(saved); setSettingsOpen(false); notify('设置已保存');
  }

  function toggleTagFilter(id: number) { setTagFilter((current) => current === id ? null : id); }
  function toggleEditorTag(id: number) { setTagIds((current) => current.includes(id) ? current.filter((x) => x !== id) : [...current, id]); }

  return (
    <div className="app" data-theme={settings.theme} style={{ fontSize: settings.fontSize }}>
      <header className="topbar">
        <div className="brand"><span className="brand-mark">砚</span><div><h1>砚台</h1><p>本地优先的个人知识库</p></div></div>
        <div className="search-wrap"><span className="search-icon">⌕</span><input data-testid="search-input" aria-label="搜索笔记" placeholder="搜索标题或正文…" value={query} onChange={(e) => setQuery(e.target.value)} /><button className="icon-btn" aria-label="清除搜索" onClick={() => setQuery('')}>×</button></div>
        <div className="top-actions"><button className="btn primary" data-testid="new-note-button" onClick={newNote} disabled={busy}>＋ 新建</button><button className="btn" data-testid="settings-button" onClick={() => { setSettingsDraft(settings); setSettingsOpen(true); }}>设置</button></div>
      </header>
      <div className="shell">
        <aside className="notebooks">
          <h2>笔记本</h2>
          <select data-testid="notebook-select" aria-label="切换笔记本" value={notebookFilter ?? ''} onChange={(e) => setNotebookFilter(e.target.value ? Number(e.target.value) : null)}>
            <option value="">全部笔记本</option>{notebooks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
          <div className="nav-list">{notebooks.map((n) => <button key={n.id} className={`nav-item ${notebookFilter === n.id ? 'active' : ''}`} onClick={() => setNotebookFilter(notebookFilter === n.id ? null : n.id)}><span>{n.name}</span><em>{n.noteCount}</em></button>)}</div>
          <div className="aside-section tags-panel" data-testid="tag-panel"><div className="section-head"><h2>标签</h2>{tagFilter ? <button className="link-btn" onClick={() => setTagFilter(null)}>清除</button> : null}</div>
            <div className="tag-list">{tags.map((t) => <button key={t.id} data-testid={`tag-filter-${t.id}`} className={`tag-item ${tagFilter === t.id ? 'active' : ''}`} onClick={() => toggleTagFilter(t.id)}><span className="tag-hash">#</span><span>{t.name}</span><em>{t.noteCount}</em></button>)}</div>
          </div>
        </aside>
        <section className="note-list-panel">
          <div className="list-head"><h2>笔记</h2><span>{total} 篇</span></div>
          <div className="note-list" data-testid="note-list">
            {notes.length === 0 ? <div className="empty">没有匹配的笔记</div> : null}
            {notes.map((n) => <article key={n.id} data-testid={`note-item-${n.id}`} className={`note-card ${selected?.id === n.id ? 'active' : ''}`} onClick={() => void openNote(n.id)}>
              <h3>{n.title}</h3><p>{n.snippet}</p><div className="note-meta"><span>{n.notebookName}</span><span>{n.updatedAt.slice(0, 10)}</span></div>
              <div className="mini-tags">{n.tags.map((t) => <span key={t.id}>#{t.name}</span>)}</div>
            </article>)}
          </div>
        </section>
        <main className="editor-panel">
          {!selected ? <div className="editor-empty"><span>砚</span><h2>翻开一页，或写下新的想法</h2><p>所有笔记与附件都保存在本机数据库中。</p></div> : <>
            <div className="editor-head">
              <div><div className="crumbs">{activeNotebook?.name ?? '笔记'}<span> / </span>{selected.id}</div><h2>{title || '未命名笔记'}</h2></div>
              <div className="editor-actions"><button className="btn" data-testid="export-button" onClick={() => void exportMarkdown()}>导出 Markdown</button><button className="btn" data-testid="save-button" onClick={() => void saveNote()} disabled={busy}>保存</button><button className="btn danger" data-testid="delete-note-button" onClick={() => void deleteNote()} disabled={busy}>删除</button></div>
            </div>
            <input ref={titleRef} className="title-input" data-testid="note-title" aria-label="笔记标题" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="笔记标题" />
            <textarea className="body-input" data-testid="note-body" aria-label="笔记正文" value={body} onChange={(e) => setBody(e.target.value)} placeholder="开始书写 Markdown…" />
            <section className="editor-section"><div className="section-head"><h3>标签</h3></div><div className="tag-picks">{tags.map((t) => <label key={t.id} className={`tag-pick ${tagIds.includes(t.id) ? 'on' : ''}`}><input type="checkbox" data-testid={`editor-tag-${t.id}`} checked={tagIds.includes(t.id)} onChange={() => toggleEditorTag(t.id)} />#{t.name}</label>)}</div></section>
            <section className="editor-section"><div className="section-head"><h3>附件</h3><button className="link-btn" data-testid="import-attachment-button" onClick={() => void importAttachment()}>＋ 导入附件</button></div>
              <div className="attachments">{selected.attachments.length === 0 ? <div className="muted">这篇笔记还没有附件</div> : selected.attachments.map((a) => <div key={a.id} className="attachment-card" data-testid={`attachment-preview-${a.id}`}><div className="attachment-head"><strong>{a.name}</strong><span>{a.byteSize} 字节</span></div><AttachmentPreview attachment={a} /></div>)}</div>
            </section>
          </>}
        </main>
      </div>
      {settingsOpen ? <div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="设置" data-testid="settings-modal"><h2>阅读设置</h2><label className="field"><span>主题</span><select data-testid="settings-theme" value={settingsDraft.theme} onChange={(e) => setSettingsDraft({ ...settingsDraft, theme: e.target.value as 'light' | 'dark' })}><option value="light">暖纸浅色</option><option value="dark">墨色深色</option></select></label><label className="field"><span>正文字号</span><input data-testid="settings-font-size" type="range" min={12} max={24} value={settingsDraft.fontSize} onChange={(e) => setSettingsDraft({ ...settingsDraft, fontSize: Number(e.target.value) })} /><b>{settingsDraft.fontSize}px</b></label><div className="modal-actions"><button className="btn" onClick={() => setSettingsOpen(false)}>取消</button><button className="btn primary" data-testid="settings-save" onClick={() => void saveSettings()}>保存设置</button></div></div></div> : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}

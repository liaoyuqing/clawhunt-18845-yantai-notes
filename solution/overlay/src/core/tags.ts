import { AppError, type BulkRenameChange, type BulkRenameConflict, type BulkRenameSpec } from './types';

export interface TagRow { id: number; name: string; parentId: number | null; path: string; depth: number; }
export interface RenamePlan {
  changes: BulkRenameChange[]; conflicts: BulkRenameConflict[]; changedTagIds: number[];
  finalNames: Map<number, string>; finalPaths: Map<number, string>;
}

export function cleanTagName(raw: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, message: '标签名不能为空' };
  if (value.length > 80) return { ok: false, message: '标签名不能超过 80 个字符' };
  if (value.includes('/')) return { ok: false, message: '标签名不能包含 /' };
  if (/[\u0000-\u001f\u007f]/.test(value)) return { ok: false, message: '标签名不能包含控制字符' };
  return { ok: true, value };
}

export function loadTagRows(db: { prepare: (sql: string) => { all: (...args: unknown[]) => unknown[] } }): TagRow[] {
  const rows = db.prepare('SELECT id, name, parent_id, path, depth FROM tags ORDER BY id').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name), parentId: r.parent_id === null || r.parent_id === undefined ? null : Number(r.parent_id), path: String(r.path), depth: Number(r.depth ?? 0) }));
}

export function subtreeIds(rows: TagRow[], rootId: number): Set<number> {
  const children = new Map<number | null, number[]>();
  for (const row of rows) { const list = children.get(row.parentId) ?? []; list.push(row.id); children.set(row.parentId, list); }
  const result = new Set<number>(); const stack = [rootId];
  while (stack.length) { const id = stack.pop()!; if (result.has(id)) continue; result.add(id); for (const child of children.get(id) ?? []) stack.push(child); }
  return result;
}

export function planBulkRename(rows: TagRow[], spec: BulkRenameSpec): RenamePlan {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const conflicts: BulkRenameConflict[] = [];
  const desiredNames = new Map<number, string>();
  if (!spec || (spec.mode !== 'tags' && spec.mode !== 'path')) throw new AppError('ARG_INVALID', 'bulk rename spec must use mode tags or path');
  if (spec.mode === 'tags') {
    if (!Array.isArray(spec.items) || spec.items.length === 0) throw new AppError('ARG_INVALID', 'tags mode requires a non-empty items array');
    const seen = new Set<number>();
    for (const item of spec.items) {
      const tagId = Number(item?.tagId); const row = byId.get(tagId);
      if (!row) { conflicts.push({ code: 'TAG_NOT_FOUND', message: `标签 ${tagId} 不存在`, tagId }); continue; }
      if (seen.has(tagId)) { conflicts.push({ code: 'TAG_NAME_INVALID', message: `标签 ${tagId} 在本批中被重复指定`, tagId, path: row.path }); continue; }
      seen.add(tagId);
      const clean = cleanTagName(item?.newName);
      if (!clean.ok) { conflicts.push({ code: 'TAG_NAME_INVALID', message: clean.message, tagId, path: row.path }); continue; }
      desiredNames.set(tagId, clean.value);
    }
  } else {
    const fromPath = String(spec.fromPath ?? ''); const row = rows.find((r) => r.path === fromPath);
    if (!row) { conflicts.push({ code: 'TAG_NOT_FOUND', message: `路径 ${fromPath} 对应的标签不存在`, path: fromPath }); }
    else {
      const clean = cleanTagName(spec.newName);
      if (!clean.ok) conflicts.push({ code: 'TAG_NAME_INVALID', message: clean.message, tagId: row.id, path: row.path });
      else desiredNames.set(row.id, clean.value);
    }
  }

  const finalNames = new Map<number, string>();
  const finalPaths = new Map<number, string>();
  const finalDepths = new Map<number, number>();
  const resolving = new Set<number>();
  function resolve(id: number): { path: string; depth: number } {
    const cached = finalPaths.get(id); if (cached !== undefined) return { path: cached, depth: finalDepths.get(id)! };
    if (resolving.has(id)) throw new AppError('TAG_CYCLE', 'tag hierarchy contains a cycle');
    resolving.add(id);
    const row = byId.get(id)!;
    const name = desiredNames.get(id) ?? row.name;
    if (row.parentId !== null && !byId.has(row.parentId)) throw new AppError('TAG_NOT_FOUND', `parent of tag ${id} is missing`);
    const parent = row.parentId === null ? null : resolve(row.parentId);
    const path = parent ? `${parent.path}/${name}` : name;
    const depth = parent ? parent.depth + 1 : 0;
    finalNames.set(id, name); finalPaths.set(id, path); finalDepths.set(id, depth); resolving.delete(id);
    return { path, depth };
  }
  for (const row of rows) resolve(row.id);

  const siblings = new Map<string, Array<{ id: number; name: string; path: string }>>();
  for (const row of rows) {
    const key = `${row.parentId === null ? 'root' : String(row.parentId)}`;
    const list = siblings.get(key) ?? [];
    list.push({ id: row.id, name: finalNames.get(row.id) ?? row.name, path: finalPaths.get(row.id) ?? row.path });
    siblings.set(key, list);
  }
  for (const list of siblings.values()) {
    const byName = new Map<string, Array<{ id: number; name: string; path: string }>>();
    for (const item of list) { const group = byName.get(item.name) ?? []; group.push(item); byName.set(item.name, group); }
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      for (const item of group) conflicts.push({ code: 'TAG_EXISTS', message: `同层已存在名为 ${item.name} 的标签`, tagId: item.id, path: item.path });
    }
  }
  for (const row of rows) {
    const depth = finalDepths.get(row.id) ?? row.depth;
    if (depth > 3) conflicts.push({ code: 'TAG_DEPTH', message: '标签层级不能超过 4 层', tagId: row.id, path: finalPaths.get(row.id) ?? row.path });
  }

  const changes: BulkRenameChange[] = [];
  for (const row of rows) {
    const name = finalNames.get(row.id) ?? row.name; const path = finalPaths.get(row.id) ?? row.path;
    if (name !== row.name || path !== row.path) changes.push({ tagId: row.id, fromPath: row.path, toPath: path });
  }
  changes.sort((a, b) => a.tagId - b.tagId);
  conflicts.sort((a, b) => (a.tagId ?? 0) - (b.tagId ?? 0) || a.code.localeCompare(b.code) || a.message.localeCompare(b.message));
  return { changes, conflicts, changedTagIds: changes.map((c) => c.tagId), finalNames, finalPaths };
}

export function applyRenamePlan(db: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } }, plan: RenamePlan): void {
  const temp = db.prepare('UPDATE tags SET path = ? WHERE id = ?');
  const final = db.prepare('UPDATE tags SET name = ?, path = ? WHERE id = ?');
  for (const change of plan.changes) temp.run(`\u0001tmp/${change.tagId}`, change.tagId);
  for (const change of plan.changes) final.run(plan.finalNames.get(change.tagId)!, plan.finalPaths.get(change.tagId)!, change.tagId);
}

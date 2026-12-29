# 等价实现（equivalent implementation）

`overlay/` 与参考解共用命令、IPC、渲染层和数据契约，但搜索索引改由 SQLite FTS5 外部内容表实现：

- `search_source` 保存切词后的标题/正文/标签字段；`search_fts` 为 external content FTS5 虚表（`content='search_source'`, `content_rowid='note_id'`），由 insert/delete/update 三个触发器与源表同步。
- 排序使用 FTS5 `bm25(search_fts, 6.0, 1.0, 2.5)`，并叠加标题/正文整词命中奖励，最终仍按 `score 降序、updatedAt 降序、id 升序` 稳定排序。
- 迁移复用相同的版本化步骤与备份/回滚契约；索引建表与重建调用的是本实现的 FTS5 分支。
- 参考解与等价解都应通过同一套 `grader/run-grade.mjs` 黑盒验收，结果见 `evidence/` 与 `grader/REVIEW.md`。

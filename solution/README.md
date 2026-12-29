# 参考解（reference solution）

`overlay/` 是按相对 `workspace/` 路径覆盖的参考实现，应用后 `npm run build` 即可运行。

## 实现要点

- 自建倒排表：`search_postings`（笔记/字段/词/位置）、`search_docs`（字段长度）、`search_terms`（文档频率）。中文按相邻双字、拉丁词与数字串切词，长度为 1 的中文片段保留单字。
- 新建、编辑、删除、设置标签、标签移动/批量重命名在同一 SQLite 事务内同步索引。
- 标签树存储 `parent_id`、`path`、`depth`；批量重命名先由同一规划器计算最终路径与冲突，预览零写入，提交在单事务中两阶段更新路径并重建受影响笔记的索引。
- ZIP 导出使用 `fflate`，按内容 SHA-256 处理同名冲突，百分号编码保留字符，缺失附件保留 `attachment://` 并写入 `manifest.json`。
- 迁移先生成带时间戳的 v1 备份，再在单事务中升级表、补附件 SHA-256、建索引表并写版本；失败回滚；`YANTAI_MIGRATION_FAIL_AT` 提供黑盒故障注入。
- 主进程建立中文菜单（`cmd-new`/`cmd-save`/`cmd-focusSearch`/`cmd-export`/`cmd-toggleTags`），菜单、按钮、快捷键共用渲染层命令服务；preload 仅暴露固定领域方法。

## 相对原提案的差异

采用 Electron 45.8.2 + Node 内置 `node:sqlite` 替代 Electron 31 + better-sqlite3，以避免原生模块 ABI 重编；参考解用显式事务同步索引而非数据库触发器。其余 React 18、TypeScript、Vite、原生菜单、离线与无账号约定保持一致。

应用方式（在评测里由 `grader/lib/variant.mjs` 完成）：把 workspace 复制到临时目录，再把本目录内容覆盖进去后构建。
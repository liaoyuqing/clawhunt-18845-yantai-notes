# Grader test catalog

Total: 106 tests. Legacy (must pass on initial): 23. Change-related (must fail on initial, pass on reference/equivalent): 83.

Generated from grader/tests/index.mjs; run `node grader/run-grade.mjs --list` for the live list.

## v1 (19)

- `v1.seed.defaults` — 默认 seed 生成确定性的 v1 库（3 笔记本 / 120 笔记 / 18 标签 / 30 附件） *(legacy)*
- `v1.info.counts-and-schema` — info 返回 v1 的计数与 schema 版本 *(legacy)*
- `v1.seed.nonempty-error` — 对非空库再次 seed 必须失败且不改动数据 *(legacy)*
- `v1.notes.get-note` — get-note 返回种子中的关键样例与附件 *(legacy)*
- `v1.notes.create-update-delete` — 新建/更新/设置标签/删除笔记的旧行为 *(legacy)*
- `v1.list-notes.legacy-paging` — list-notes 旧列表形态的 limit/offset 与排序 *(legacy)*
- `v1.list-notes.tag-filter` — list-notes 按扁平标签筛选与 noteCount 一致 *(legacy)*
- `v1.tags.seed-list` — list-tags 返回 18 个旧标签且稳定排序 *(legacy)*
- `v1.attachments.import-get` — import-attachment 与 get-note 附件内容往返 *(legacy)*
- `v1.export-md.single` — export-md 单篇导出保持旧行为与字面量正文 *(legacy)*
- `v1.settings.get` — get-settings / save-settings 读写主题与字号并跨进程持久 *(legacy)*
- `v1.cli.error-contract` — CLI 失败时 stderr JSON、非零退出与常见错误码 *(legacy)*
- `v1.seed-samples` — seed-samples 默认生成 6 份不同的 v1 小样本 *(legacy)*
- `v1.ui.launch-and-title` — 真实 Electron 窗口启动、固定标题与旧笔记列表 **[Electron UI]** *(legacy)*
- `v1.ui.edit-save` — Electron 中打开笔记、编辑正文并保存到数据库 **[Electron UI]** *(legacy)*
- `v1.ui.create-delete` — Electron 中新建笔记、保存、搜索并删除 **[Electron UI]** *(legacy)*
- `v1.ui.tag-filter` — Electron 标签面板按旧标签筛选笔记 **[Electron UI]** *(legacy)*
- `v1.ui.attachment-preview` — Electron attachment-preview-<id> 预览导入的附件 **[Electron UI]** *(legacy)*
- `v1.ui.settings-modal` — Electron 设置弹窗可打开、修改主题与字号并保存生效，重新打开仍持久 **[Electron UI]** *(legacy)*

## search (15)

- `search.empty-query-legacy` — 空 query 复用旧列表形态与排序，分页 total/hasMore 正确
- `search.whitespace-query-legacy` — 只含空白的 query 与空 query 完全一致
- `search.response-shape` — search 响应字段、score、matchedFields 与 snippet 约定
- `search.tokenize.cjk-bigram` — 中文连续片段切成相邻双字词，单字保留，标点忽略
- `search.tokenize.latin-normalize` — NFKC、小写与拉丁/数字串切词
- `search.and-semantics` — 多词查询是 AND，词可分布在标题与正文
- `search.ranking.title-above-body` — 标题命中相关度高于仅正文命中（同长度同词频）
- `search.matched-fields` — matchedFields 区分 title / body / tag，标签字段可独立命中
- `search.filters.notebook-tag-descendants` — 笔记本/标签筛选可叠加，标签筛选包含全部后代
- `search.pagination` — search 分页 limit/offset 稳定、无重复、hasMore 与 total 正确
- `search.persist-across-processes` — 索引跨进程/重启持久化，无需每次重建
- `search.sync.create-update-delete` — 新建/改标题/改正文/删除在同一流程内同步索引
- `search.sync.tags` — 设置标签、批量改名/移动后标签索引与查询同步
- `search.rebuild-idempotent` — rebuild-search 清空重建，结果与计数幂等
- `search.performance` — 10,000 条笔记的建库/索引、重启查询与增量保存耗时在宽松上限内

## ui-search (7)

- `ui.search.basic-highlight` — 结果卡片使用 search-result-title/snippet 与 mark[data-testid=search-hit] 高亮原始文字 **[Electron UI]**
- `ui.search.escape-xss` — 高亮按纯文本转义，<script> 字面量不执行也不注入 DOM **[Electron UI]**
- `ui.search.bigram-fallback` — 查询片段未连续出现时退回高亮命中的双字词 **[Electron UI]**
- `ui.search.editor-unchanged` — 高亮不改编辑区 Markdown 原文，打开笔记后 note-body 与数据库逐字符一致 **[Electron UI]**
- `ui.search.empty-restores-list` — 清空搜索恢复未过滤旧列表，search-hit 消失 **[Electron UI]**
- `ui.search.nfkc-case` — 查询做 NFKC 与大小写归一，高亮仍显示原始文字 **[Electron UI]**
- `ui.search.and-query` — 多词 AND 查询与无结果状态（Electron UI） **[Electron UI]**

## tags (16)

- `tags.v1-migrated-flat` — v1 扁平标签无损迁为根级树（depth 0、parentId 空、path=name）
- `tags.create.tree-and-depth` — 新建根/子标签生成 path 与 depth，最多 4 层（depth 0..3）
- `tags.create.validation` — 标签名校验（空、斜杠、80 字符、去空白、同层唯一、父级不存在）
- `tags.move.subtree-and-associations` — move-tag 调整父级后自己与全部后代的 path/depth 一起更新，关联不丢
- `tags.move.validation` — move-tag 拒绝循环、超深、冲突、不存在的父级且不改库
- `tags.list.consistency` — list-tags 字段一致：path/depth/parentId 与稳定排序
- `tags.preview.tags-mode` — 预览（所选标签模式）统计受影响笔记数、fromPath/toPath 与冲突，且 applied:false
- `tags.preview.path-mode` — 预览（路径前缀模式）解析 fromPath 并列出后代变化与 TAG_NOT_FOUND
- `tags.preview.no-write` — 预览不得写库（标签、笔记、数据库文件均不变）
- `tags.bulk.tags-mode` — 批量重命名（所选标签模式）在单事务内应用并同步后代路径
- `tags.bulk.path-mode` — 批量重命名（路径前缀模式）应用并更新后代与关联
- `tags.bulk.ancestor-descendant` — 同时选中祖先与后代时最终路径一起重算（两种输入顺序）
- `tags.bulk.swap` — 交换两个同级标签名称在最终无重名时可通过
- `tags.bulk.conflicts-and-atomic` — 批量重命名冲突（最终重名/已有/非法/不存在）整批不改并列冲突
- `tags.bulk.affected-notes-distinct` — affectedNotes/noteIds 按 distinct 笔记计数（含全部后代）
- `tags.filter.descendants-notes` — 按标签筛选笔记包含全部后代（list-notes --tag）

## ui-tags (5)

- `ui.tags.panel-create` — 标签面板钩子完整，可通过 UI 新建子标签 **[Electron UI]**
- `ui.tags.move` — 移动标签弹窗确认后更新父子关系与 path **[Electron UI]**
- `ui.tags.bulk-preview-apply` — 批量重命名弹窗：预览显示受影响笔记数，无冲突时应用并刷新 **[Electron UI]**
- `ui.tags.bulk-conflict-disables-apply` — 批量重命名冲突时列出冲突、禁用应用按钮且不改库 **[Electron UI]**
- `ui.tags.filter-descendants` — 标签面板筛选包含后代标签的笔记（Electron UI） **[Electron UI]**

## export (12)

- `export.zip.structure-and-manifest` — ZIP 结构、notes/attachments 命名与 manifest 固定字段
- `export.zip.markdown-format` — 笔记 Markdown 固定为 # 标题  正文  且仅用 LF
- `export.zip.attachment-links-encoding` — 附件文件名的空格/括号/#/?/% 百分号编码，Markdown 链接同步使用相对路径
- `export.zip.reuse-same-content` — 不同原始文件名引用相同内容时链接/清单一致（可复用同一文件）
- `export.zip.collision-disambiguation` — 同名不同内容生成不冲突文件名，且 md 链接指向正确内容
- `export.zip.missing-attachment` — 缺失附件不丢链：保留 attachment://、导出成功并写入 manifest.missing
- `export.zip.only-referenced-and-selected` — 仅导出选中笔记与被引用附件（含跨笔记引用、排除未引用附件）
- `export.zip.manifest-deterministic` — 同一输入重复导出 manifest 与内容稳定，不写时间戳
- `export.zip.readonly-source` — 导出只读源库：数据库文件、笔记正文、标签与附件记录前后一致
- `export.zip.multiple-notes` — export-zip --notes 多选导出
- `export.zip.requires-note` — export-zip 没有任何选中笔记时报错
- `export.zip.note-not-found` — export-zip 选中不存在的笔记返回 NOTE_NOT_FOUND

## ui-export (2)

- `ui.export.default-current-and-cancel` — 导出弹窗默认勾选当前笔记，取消关闭弹窗且不写文件 **[Electron UI]**
- `ui.export.multiselect-zip` — 导出弹窗多选后确认，直接写入 YANTAI_EXPORT_DIR 的时间戳 .zip **[Electron UI]**

## migration (14)

- `migrate.status.v1-no-write` — migrate-status 在 v1 返回待办且不写库
- `migrate.status.v2` — migrate-status 在 v2 返回 current=2 且 pending 为空
- `migrate.backup.valid-v1` — migrate 先生成带时间戳的 .sqlite 备份，备份可打开且 schema=1
- `migrate.success-and-tags` — migrate 返回 from/to/applied/items，旧扁平标签迁为根级
- `migrate.data-preserved` — 迁移保留旧笔记 id/时间/标题/正文/笔记本、标签配对与附件内容
- `migrate.index-built` — 迁移为已有笔记建立倒排索引，迁移后无需重建即可查询
- `migrate.idempotent` — v2 库再次 migrate 返回 applied:false，不改数据、不新建备份
- `migrate.fault.before-commit` — 故障注入 before-commit：抛出 MIGRATION_FAULT 并完整回滚为 v1
- `migrate.fault.after-tags` — 故障注入 after-tags：抛出 MIGRATION_FAULT 并完整回滚为 v1
- `migrate.fault.after-attachments` — 故障注入 after-attachments：抛出 MIGRATION_FAULT 并完整回滚为 v1
- `migrate.fault.after-index` — 故障注入 after-index：抛出 MIGRATION_FAULT 并完整回滚为 v1
- `migrate.fault.recovery-rerun` — 故障失败后修复条件重跑可从 v1 正常迁移，旧备份保留
- `migrate.fault.message-and-backup` — 失败错误信息包含恢复说明与备份位置，备份可正常打开
- `migrate.samples.all` — seed-samples 的 6 份不同种子 v1 旧库都能迁移并保真

## ui-migration (3)

- `ui.migrate.v1-auto-banner` — 已有 v1 库启动时自动迁移并显示 data-version=2 的 migration-banner **[Electron UI]**
- `ui.migrate.new-db-seed` — 新库启动时先按 v1 种子创建再自动迁移到 v2，并显示状态条 **[Electron UI]**
- `ui.migrate.failure-hint` — 启动迁移失败时不丢数据，界面显示带备份文件名的恢复提示 **[Electron UI]**

## menu (9)

- `menu.structure-and-labels` — 中文原生菜单顶层含 文件/编辑/视图，子项与角色正确 **[Electron UI]**
- `menu.accelerators` — 五个命令菜单项的加速键与固定 id 一致 **[Electron UI]**
- `menu.default-enabled` — 无上下文限制时五个命令默认可用 **[Electron UI]**
- `menu.disabled-on-search-focus` — 焦点在搜索框时四个后台命令菜单与按钮禁用，focusSearch 可用，失焦恢复 **[Electron UI]**
- `menu.disabled-on-modals` — 设置、导出、批量重命名、移动标签弹窗打开时五个命令菜单与按钮都禁用，关闭后恢复 **[Electron UI]**
- `menu.shortcuts-basic` — Ctrl+K 聚焦搜索、Ctrl+Shift+T 切换标签面板、Ctrl+E 打开导出、Ctrl+N 新建（仅一次） **[Electron UI]**
- `menu.shortcut-save` — Ctrl+S 保存当前编辑内容到数据库 **[Electron UI]**
- `menu.blocked-in-search` — 搜索框聚焦时快捷键与菜单点击都不能执行后台命令 **[Electron UI]**
- `menu.click-invokes-commands` — 菜单点击与快捷键/按钮走同一命令：新建、聚焦搜索、切换标签面板、导出 **[Electron UI]**

## security (4)

- `security.window-title` — 窗口标题固定为「砚台 · 离线知识库」 **[Electron UI]** *(legacy)*
- `security.webpreferences` — BrowserWindow 启用 contextIsolation 且禁用 nodeIntegration **[Electron UI]** *(legacy)*
- `security.no-node-globals` — 渲染层不暴露 require/process/Buffer/module **[Electron UI]** *(legacy)*
- `security.no-arbitrary-ipc` — preload 不暴露通用 invoke/send 或任意 IPC 通道 **[Electron UI]** *(legacy)*


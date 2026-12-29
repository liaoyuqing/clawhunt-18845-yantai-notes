# 「砚台」离线知识库 · Electron 需求变更题

## 一、任务说明

「砚台」是一个虚构的本地优先个人知识库桌面应用：所有笔记、标签和附件只保存在本机 SQLite 数据库中，不登录账号、不联网同步。初始 `workspace/` 是 v1：可以新建、编辑、删除笔记，切换笔记本，按扁平标签筛选，按标题/正文子串搜索，导入并预览附件，导出单篇 Markdown，以及保存主题与字号设置。

你要在**保留全部 v1 旧功能**的前提下完成下面五项需求变更，并把应用数据库升级到 v2。允许重构，允许更换内部实现；不得引入网络服务、账号、遥测或真实用户数据。界面文字使用中文。

### 既有环境（不要假设题面之外的东西）

- Node.js 22 或更新；`npm install` 后可用 Electron 45、Playwright Core、Vite 5、React 18、TypeScript 5 与 `fflate`。Electron 在 `npm install` 时下载一次，之后可离线运行。
- 数据访问使用 Node 内置 `node:sqlite`（Electron 45 主进程与 Node 22 均支持），不要求原生重编模块。
- 入口：在 `workspace/` 中 `npm run build` 生成 `dist/`；`npm start` 启动 Electron；`node dist/cli/yantai.js <命令>` 为无界面 CLI。
- 数据文件位置由环境变量 `YANTAI_DB` 指定；备份目录为 `YANTAI_BACKUP_DIR`；非交互导出目录为 `YANTAI_EXPORT_DIR`；非交互导入文件为 `YANTAI_IMPORT_FILE`。没有这些变量时使用应用默认目录/系统对话框。
- 窗口：标题固定为 `砚台 · 离线知识库`；`contextIsolation` 为真、`nodeIntegration` 为假、不暴露 `require`/`process`；preload 只暴露有名字的固定方法，不暴露通用 `invoke`/`send` 或任意通道。

### 初始数据（`seed` 命令的默认值，必须保持确定性）

- 3 个笔记本：`工作台`、`研究札记`、`生活手账`（id 1..3）。
- 120 条 Markdown 笔记（id 1..120），18 个扁平标签（`技术`、`前端`、`后端`、`数据库`、`设计`、`产品`、`阅读`、`写作`、`灵感`、`项目`、`会议`、`计划`、`复盘`、`学习`、`工具`、`生活`、`旅行`、`健康`，id 1..18），30 个附件。前 30 条笔记各有一个附件，正文以 `![名称](attachment://附件id)` 或 `[名称](attachment://附件id)` 引用。
- 固定种子 18845。关键样例：id 1 标题 `离线知识库设计`，正文含 `用倒排索引提升检索速度`；id 2 标题 `Electron 菜单草稿`；id 3 标题 `迁移演练记录`；id 4 标题 `高亮与转义`，正文含字面量 `<script>window.__yantaiXss=1</script>`（必须按文字显示，绝不能执行或注入 DOM）；id 5 标题 `标签整理计划`。
- `seed-samples --dir <目录>` 生成 6 份不同种子的小型 v1 旧库样本（每份至少 20 条笔记），用于迁移兼容性演练；默认 `seed` 只创建 v1 库。

## 二、五项需求变更

### 变更一：倒排检索与高亮

1. 旧子串扫描升级为**持久化倒排索引**：标题、正文、标签三个字段分别建索引，记录笔记、字段与位置信息（等价实现可使用 FTS5 等不同表结构，但重启后索引仍在，且可从笔记重建）。
2. 切词：对文本做 NFKC、转小写；中文连续片段（CJK 统一表意文字）长度 ≥2 时切成相邻双字词（如 `知识库` → `知识`、`识库`），长度 1 时保留单字；拉丁字母/数字连续串作为一个小写词。标点和空白忽略。
3. 查询：对查询做相同切词并去重；多个词是 AND（每个词都要在标题、正文或标签至少一个字段命中）；标题、正文、标签任一命中即返回。排序必须让标题命中高于仅正文命中：按词频、字段权重（标题 > 标签 > 正文）、长度归一与逆文档频率计算相关度，稳定次序为 `score 降序、updatedAt 降序、id 升序`。
4. 空查询（或只含空白）返回未过滤的旧列表形态：按 `updatedAt 降序、id 降序`，`score` 为 0。筛选条件（笔记本、标签）可叠加；标签筛选包含该标签的全部后代标签。分页 `limit`/`offset` 稳定，响应含 `total`、`hasMore`。
5. 索引随新建、编辑、删除、改标题/正文、设置标签、标签改名/移动/批量重命名在同一事务内同步；任何一步失败时数据与索引都不留下半更新。
6. 高亮：结果列表按查询中的中文连续片段和拉丁词，在标题、正文摘要里用 `<mark data-testid="search-hit">` 包裹命中的原始文字；整段未连续出现时可退回高亮命中的双字词。必须按纯文本分段渲染并转义，不得用未转义的 HTML 拼接；编辑区中的 Markdown 原文一个字也不能改。
7. CLI `rebuild-search` 可清空并重建索引，结果幂等。

### 变更二：标签层级与批量重命名

1. v1 标签无损迁为树：旧标签默认根级（depth 0、parentId 为空、path 等于自身名称）。子标签 path 为 `父路径/子名称`，最多 4 层（depth 0..3）。
2. 同层名称必须唯一（按 path 全局唯一）；标签名不能为空、不能含 `/`、首尾空白须去除、最长 80 字符。循环父子关系（把自己/后代设为父级）必须拒绝。
3. 支持新建根/子标签、调整父级。调整父级后，自己与全部后代 path/depth 一起更新；超出 4 层或与既有标签冲突时整次操作拒绝且不改库。
4. 按标签筛选时包含全部后代标签；笔记与标签的关联按标签 id 保存，因此改名/移动不丢关联。
5. 批量重命名两种模式：
   - 所选标签：`{"mode":"tags","items":[{"tagId":1,"newName":"工程"}]}`，可同时给多个标签改名；同时选中祖先和后代时，最终路径须一起重算。
   - 路径前缀：`{"mode":"path","fromPath":"技术/数据库","newName":"存储"}`，把该路径对应标签重命名为同一父级下的新名字，后代随之更新。
   - 预览必须先给出受影响笔记数（distinct 笔记，含后代标签关联）、每项 fromPath/toPath、冲突列表；有冲突时整批不改并列出 `TAG_EXISTS`/`TAG_DEPTH`/`TAG_NOT_FOUND`/`TAG_NAME_INVALID` 等；无冲突才可在**单个事务**内原子更新。不得覆盖或合并已有标签。
   - 同批改名最终出现同层重名即冲突；交换两个同级标签名字若最终无重名可通过。冲突列表至少包含冲突代码、相关 tagId/path。
6. 提供预览和提交两个 CLI 命令；预览不得写库。

### 变更三：Markdown 导出保留附件链接

1. v2 新增 ZIP 导出：把所选笔记（至少一篇）导出为一个 ZIP；每篇 Markdown 放 `notes/note-<id>.md`，内容为 `# <标题>\n\n<正文>\n`（换行 LF）。
2. 只复制被导出笔记正文实际引用到的附件；放在 `attachments/<编码后的文件名>`。正文中每个 `attachment://<附件id>` 链接改写为从 Markdown 文件到附件文件的相对链接 `../attachments/<编码后的文件名>`。
3. 文件名的空格与括号等 URL 保留字符必须百分号编码（如 `架构 草图 (初稿).svg` → `架构%20草图%20%28初稿%29.svg`）；不同原始文件名引用同一内容可复用，同一原始文件名但内容不同必须生成不冲突的名字（如 `stem-<sha256 前8位>.<ext>`，仍冲突则追加 `-2` 等）。
4. 缺失附件不能静默丢链：正文保留原 `attachment://<id>`，导出仍成功，并在根 `manifest.json` 的 `missing` 中列出 `noteId`、`attachmentId`、`reference`。
5. `manifest.json` 固定包含 `version`（1）、`notes`（含 id/title/file）、`attachments`（含 id、原 name、`file`、sha256、`noteIds`）、`missing`。附件项的 `file` 必须是 ZIP 内实际相对路径（文件名已百分号编码），`noteIds` 是引用该附件的所选笔记 id 列表。导出不写时间戳，保证同样输入得到稳定清单；不得包含未被引用附件或未选中笔记。
6. 导出只读源库：不改笔记正文、附件记录、关联或原链接；源库在导出前后数据一致。
7. 旧 `export-md` 单篇纯 Markdown 导出继续可用（保持旧行为，不改附件链接）。

### 变更四：本地数据库迁移兼容旧数据

1. schema 版本由 v1 升 v2。`migrate-status` 不得改库，返回 `currentVersion`、`targetVersion:2`、`pending`（v1 时非空的可读待办项数组；v2 时为空）。
2. `migrate --backup-dir <目录>`：先把 v1 库完整备份为目录下带时间戳的 `.sqlite` 文件（备份本身可被 SQLite 正常打开且 schema_version=1），再**在单个 SQLite 事务中**建 v2 结构、迁扁平标签、补附件摘要字段、为已有笔记建立倒排索引并记录版本。任一步失败必须整体回滚，原库仍为可用 v1，已有数据不变，备份不自动删除；错误信息给出可执行的恢复说明与备份位置。
3. 迁移必须幂等：v2 库再次 `migrate` 返回 `applied:false`，不改数据、不新建备份。失败后修复条件重跑必须能从 v1 正常迁移成功。
4. 迁移不改变旧笔记的 id、创建/更新时间、标题、正文、笔记本；不改变旧标签 id/名称和 note_tags 配对；不改变附件 id、原文件名、MIME、大小与内容。旧标签默认根级，旧 tag 关联继续有效。
5. 可测试的故障注入：`migrate` 支持环境变量 `YANTAI_MIGRATION_FAIL_AT=after-tags|after-attachments|after-index|before-commit`。迁移执行到对应阶段后抛出 `MIGRATION_FAULT`，必须触发事务完整回滚；该环境变量只用于演练，正常为空。
6. 应用启动时：新库先按 v1 种子创建再自动迁移到最新版；已有 v1 库自动执行迁移（默认备份到 `YANTAI_BACKUP_DIR`，未设置时为数据库同级的 `backups/`），成功后界面显示 `data-testid="migration-banner"` 的状态条（文案含 `v2`）；启动迁移失败时不得丢数据，界面显示带备份文件名的恢复提示。

### 变更五：原生菜单与快捷键

1. 主进程设置中文原生菜单，顶层至少有 `文件`、`编辑`、`视图`。`文件` 中提供新建、保存、导出 ZIP；`视图` 中提供聚焦搜索、切换标签面板；`编辑` 使用系统撤销/重做/剪切/复制/粘贴角色。
2. 命令与跨平台加速键：`new`=`CommandOrControl+N`，`save`=`CommandOrControl+S`，`focusSearch`=`CommandOrControl+K`，`export`=`CommandOrControl+E`，`toggleTags`=`CommandOrControl+Shift+T`。菜单项的 `id` 固定为 `cmd-new`、`cmd-save`、`cmd-focusSearch`、`cmd-export`、`cmd-toggleTags`。
3. 菜单点击、界面按钮、键盘快捷键必须调用同一套命令服务，显示同一禁用态。快捷键由渲染层命令服务统一拦截（菜单项可显示 accelerator 但不重复触发）。
4. 上下文保护：焦点在搜索输入框时，除 `focusSearch` 外四个后台命令不可执行且菜单项对应禁用；弹窗（导出、批量重命名、移动标签、设置）打开时五个命令都不可执行且菜单项禁用；导出进行中也全部禁用。按钮、快捷键、菜单三处的禁用态保持一致。
5. 命令经白名单 IPC 由主进程发到渲染层（如 `app:command`）；preload 只暴露固定的订阅方法与领域方法，不暴露任意通道。

## 三、用户体验与稳定测试钩子

旧界面保留下列 `data-testid`：`search-input`、`new-note-button`、`note-title`、`note-body`、`save-button`、`delete-note-button`、`export-button`、`settings-button`、`settings-modal`、`note-list`、`note-item-<id>`、`tag-filter-<id>`、`notebook-select`、`attachment-preview-<id>`、`import-attachment-button`。导出、删除、设置等异步动作给出可见 toast 或错误提示。为统一命令禁用态，v2 的 `export-button` 改为打开 ZIP 导出弹窗（等同 `export` 命令）；旧单篇纯 Markdown 导出继续由编辑器内的 `export-markdown-button` 与 CLI `export-md` 提供。

新界面至少提供并要求以下钩子：

- 搜索：`data-testid="search-hit"` 的所有 `<mark>`；结果卡片仍用 `note-item-<id>`，标题与摘要分开可定位（`search-result-title`、`search-result-snippet`）。高亮之后，编辑区 `note-body` 的文本必须与数据库原文逐字符一致。
- 标签面板：`tag-panel`、`toggle-tags-button`、`tag-row-<id>`、`tag-filter-<id>`、`tag-checkbox-<id>`、`bulk-rename-open`、`tag-new-toggle`、`tag-new-name`、`tag-new-parent`、`tag-new-submit`。
- 批量重命名弹窗：`bulk-rename-modal`、`bulk-new-<tagId>`（所选标签模式）、`bulk-mode-path`、`bulk-from-path`、`bulk-new-path-name`（路径模式）、`bulk-preview-button`、`bulk-affected`、`bulk-conflicts`、`bulk-apply-button`。有冲突或未预览时 `bulk-apply-button` 禁用；成功应用后弹窗关闭、标签与列表刷新。
- 移动标签：`tag-move-button-<id>`、`tag-move-modal`、`tag-move-parent`、`tag-move-confirm`。
- 导出：`export-modal`、`export-option-<id>`、`export-confirm`、`export-cancel`。默认勾选当前笔记；可在弹窗中多选。确认后若 `YANTAI_EXPORT_DIR` 已设置，直接写入该目录（文件名以时间戳开头、扩展名 `.zip`），不弹系统保存框；否则打开系统保存框。取消保存框则保持弹窗。
- 迁移：`migration-banner`（`data-version` 为实际 schema 版本）。

候选应保证真实 Electron 窗口可用；不得用只在浏览器中运行的假壳替换桌面端。核心逻辑必须能被 Node 直接黑盒调用，便于验收。

## 四、CLI 契约（无界面、供独立验收）

`node dist/cli/yantai.js <command> ...`，成功在 stdout 输出单行 JSON `{"ok":true,"data":...}` 且退出 0；失败在 stderr 输出 `{"ok":false,"error":{"code":"...","message":"..."}}` 且退出非 0。所有路径参数可接受相对/绝对路径，输出统一 UTF-8。表格中的“新增”是本题要求的改动；没标“新增”的命令 v1 已有，必须继续工作。

| 命令 | 参数 | 返回/语义 |
| --- | --- | --- |
| `seed` | `--db --notes --tags --attachments --seed` | 创建 v1 库并返回 `{notebooks,notes,tags,attachments,schemaVersion,seed}`；非空库报错 |
| `seed-samples` | `--dir [--count]` | 返回 `{samples:[{path,summary}]}`，默认 6 份 |
| `info` | `--db` | `{schemaVersion,notebooks,notes,tags,attachments}` |
| `list-notes` | `--db [--notebook] [--tag] [--query] [--limit 20] [--offset 0]` | v2 非空 query 走新搜索；空 query 为旧列表形态；筛选/分页一致 |
| `get-note` | `--db --id` | 完整笔记、标签、附件（附件含 `dataBase64`，大附件可为 null） |
| `create-note` | `--db --notebook --title --body [--tags id,id]` | 新建并同步索引 |
| `update-note` | `--db --id [--title] [--body] [--tags id,id]` | 更新并同步索引；`--tags` 省略表示不改标签 |
| `delete-note` | `--db --id` | 删除并清理索引/附件 |
| `list-tags` | `--db` | 稳定排序，每项 `{id,name,parentId,path,depth,noteCount}` |
| `create-tag` | `--db --name [--parent]` | 新增；父级不存在/同层重名/超深给出错误码 |
| `set-note-tags` | `--db --id --tags id,id` | 替换笔记标签并同步索引 |
| `import-attachment` | `--db --note --file [--name]` | 新增附件，返回 `{id,noteId,name,mime,byteSize}` |
| `export-md` | `--db --note --out` | 旧单篇 Markdown 导出 |
| `get-settings` / `save-settings` | 按 v1 | 继续可用 |
| `search`（新增） | `--db --query [--notebook] [--tag] [--limit 20] [--offset 0]` | 返回 `{items,total,limit,offset,hasMore}`；每项含 `{id,notebookId,notebookName,title,snippet,updatedAt,tags,score,matchedFields}`；空 query 与 `list-notes` 一致 |
| `rebuild-search`（新增） | `--db` | 返回 `{indexed}`，可重复调用 |
| `move-tag`（新增） | `--db --id --parent <id|none>` | 返回更新后的标签对象；非法时退出非零且不改库 |
| `preview-bulk-rename`（新增） | `--db --spec <JSON>` | 纯预览；返回 `{applied:false,affectedNotes,noteIds,changes,conflicts}` |
| `bulk-rename`（新增） | `--db --spec <JSON>` | 无冲突才原子应用，返回同上但 `applied:true`；有冲突 `applied:false` 且不改库 |
| `export-zip`（新增） | `--db --out <zip> [--note id] [--notes id,id]` | ZIP 导出；返回 `{out,noteCount,attachmentCount,missing}`；源库只读 |
| `migrate-status`（新增） | `--db` | `{currentVersion,targetVersion,pending}`，不写库 |
| `migrate`（新增） | `--db --backup-dir <dir>` | `{from,to,applied,backupPath,items}`；支持故障注入环境变量；成功或失败都必须让库可打开 |

常见错误码：`NOTE_NOT_FOUND`、`NOTEBOOK_NOT_FOUND`、`TAG_NOT_FOUND`、`TAG_EXISTS`、`TAG_CYCLE`、`TAG_DEPTH`、`TAG_NAME_INVALID`、`ARG_INVALID`、`ARG_MISSING`、`MIGRATION_FAULT`、`MIGRATION_FAILED`。允许新增内部错误码，但已列出的必须按语义使用。

## 五、性能与正确性基线

- 10,000 条合成笔记（每条约 200 个汉字，3 个标签）在存在并行负载的共享主机上：首次完成索引与建库 ≤ 40 秒；重启并打开同一库后，单次查询返回前 20 条 ≤ 4 秒；增量编辑并保存单条 ≤ 4 秒。阈值是宽松上限，验收记录实际耗时，不使用易抖动的毫秒断言。
- 检索结果不得因为重启丢失；索引重建前后同一查询的 id 集合与顺序一致（按文档规定的稳定排序）。
- 迁移、标签批量改名、笔记保存都必须原子；失败后数据库仍可查询，且不留下半成品。

## 六、题包仓库与评测约定（评测脚本使用）

本仓库根目录是完整题包，不是候选的个人提交：

- `workspace/`：初始 v1 工程，候选从这里改；保留旧功能，同时必须能在干净拷贝上用 `npm install`、`npm run build` 启动。
- `solution/overlay/`：参考解（按相对 workspace 的路径覆盖文件）；`equivalent/overlay/`：另一套独立正确实现（不同索引/迁移实现，但相同外部契约）；两者均须在同一套验收下通过。
- `mutants/`：不少于 8 份单点缺陷副本，每份附 `mutant.json`（id、description、expectedFailures、overlay 相对路径）；验收逐个运行并确认命中预期失败。
- `grader/`：独立黑盒验收。`npm run yt:grade` 跑初态/参考解/等价解；`npm run yt:mutants` 跑缺陷副本；`npm run yt:pack` 核对四件套和许可；`npm run yt:replay` 在干净临时目录复跑两遍（同种子数据一致、初态旧功能可用、新功能缺失）；`npm run yt:rights` 核对来源授权。所有脚本退出码 0 才可通过。
- 所有验收必须能在 Windows + Node 22 上从仓库根 `npm install` 后离线运行（首次安装 Electron 除外）；验收脚本自行构建临时副本，不修改 `workspace/` 源树。
- 额外资源目录：`rights/`、`evidence/` 与根 `README.md`。

## 七、许可与来源

应用名称、场景、种子数据、图标和全部代码均为本题包原创合成。代码以 MIT 许可发布，题面/文档/合成数据/自绘图标以 CC BY 4.0 发布；许可 AI 模型训练、评测、再分发和改写加工。不得放入真实生产数据、真实用户信息、有效凭据或无权对外交付的第三方内容。依赖许可证与素材来源逐项记录在 `rights/PROVENANCE.md`。
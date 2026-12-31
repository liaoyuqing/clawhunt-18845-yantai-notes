# 砚台 Electron 离线知识库 · ClawHunt #18845 — 独立 verifier 设计复核报告

版本：review-v2（复核对象为复核输入基线副本的 `grader/` 现行 106 项 eval 与 TASK.md）。日期：2026-12-31。

## 0. 身份、独立边界与声明

- 复核者身份：**独立上下文 AI 子代理** `delivery-18845/verifier-reviewer`（父代理 delivery-18845 委派的独立复核者）；**不是人类工程师，没有任何人类签章、资质或人类参与**。
- 独立上下文凭证：复核会话的 `$env:DSH_SESSION_ID` 原样记录在交付工作目录下的 `reviewer-session-id.txt`（UTF-8 无换行）。为避免公开仓库暴露会话标识，本报告不写出该 id 原文；复核者为与本轮实现作者、原 grader 作者、原参考解作者不同上下文的独立 AI 子代理。
- 独立性：与本轮交付实现作者、原 grader 作者、原参考解作者不是同一上下文。
- 阅读边界（严格遵守）：仅阅读 `TASK.md`（复核输入基线副本）、同目录 `package.json`，以及 复核输入基线副本的 `grader/{run-grade.mjs,run-mutants.mjs,gen-catalog.mjs,lib/*.mjs,tests/*.mjs}` 源码；只运行预构建三变体工作区的 `dist/cli/yantai.js` 黑盒 CLI（未阅读其 dist 打包源码），以及必要时用其预构建 Electron 做启动验证（本次未跑 GUI 测试，见 §3 限制）。
- **未阅读** 候选实现工作区源码；**未阅读** 参考解/等价解/缺陷副本源码；**未阅读** 原 grader/REVIEW.md、测试目录、任何 evidence/reports/旧评审正文；未 grep/glob 搜索工作区根目录。
- 黑盒探针均由脚本直接 spawn 预构建 `dist/cli/yantai.js`，没有读 `dist` 打包代码反推实现。探针脚本位于 复核工作目录 `reviewer-scratch/`（不随仓库分发）。
- 唯一任务契约：`TASK.md`（复核输入基线副本）。其 SHA-256（本次复核输入基线）为：

  ```
  4C8784EC63BA1913615238559EA12BDAC54CA855C95E9E50B20FAF96381D01EC
  ```

  输入文件哈希基线另记于交付工作目录的基线文件（未放入复核输入副本、不随公开仓库分发；记录 TASK.md、package.json、run-grade.mjs、run-mutants.mjs 及 grader/lib、grader/tests 所有 .mjs 的 SHA-256）。

### 方法与限制（如实）

- 方法：静态逐项审阅 12 个测试文件共 106 个测试定义及其断言（并用 `node --check` 检查补丁语法）；用 `node grader\run-grade.mjs --list` 核对清单（106 tests = legacy 23 + change 83，其中 legacy 含 security 4）；用预构建 reference CLI 做了性能、导出 ZIP、批量重命名、错误输出位置、查询去重/排序词频长度权重、seed-samples 等少量黑盒探针；未运行完整 106 项，也未跑 11 个 mutants（按任务“优先静态审计 + 少量关键黑盒探针”，且前期无 playwright-core 解析、在复核输入副本下建 node_modules junction 后才可用）。
- 限制：本复核是**设计复核与断言强度审计**，不是通过性验收；所有 `pass/weak/gap` 判定是对断言代码相对 TASK 契约的静态判定，不代表参考实现实际通过或失败（除黑盒探针明确记录的行为）。未运行完整 UI 测试；UI 断言是否能在 reference/initial 上通过未实测。
- 已知环境事实：初始在复核输入副本运行 `node grader\run-grade.mjs --list` 报 `Cannot find package 'playwright-core' imported from ...grader/lib/electron.mjs`；在该目录建 `node_modules` junction 指向 `run/reference-workspace/node_modules` 后 `--list` 成功输出 106 tests（此为运行器依赖解析问题，不是断言失败；未改原 verifier 或实现文件）。

## 1. 重新推导的契约→预期结果摘要（仅依据 TASK.md）

- **v1 旧功能全保留**（§一、§四）：seed 默认确定性（3 笔记本、120 笔记、18 扁平标签、30 附件、固定种子 18845，关键样例 id1 离线知识库设计含正文“用倒排索引提升检索速度”、id2 Electron 菜单草稿、id3 迁移演练记录、id4 高亮与转义含字面 `<script>window.__yantaiXss=1</script>`、id5 标签整理计划）；seed-samples 默认 6 份不同种子的 v1 旧库样本（每份≥20 笔记）；seed 非空报错；旧 CLI seed/info/list-notes/get-note/create-note/update-note/delete-note/list-tags/create-tag/set-note-tags/import-attachment/export-md/get-settings/save-settings 继续工作；旧 UI 钩子（search-input/new-note-button/note-title/note-body/save-button/delete-note-button/export-button 改开 ZIP 弹窗/settings-button/settings-modal/note-list/note-item-id/tag-filter-id/notebook-select/attachment-preview-id/import-attachment-button/export-markdown-button）保留；旧附件预览与主题/字号设置、export-md 保持旧行为（不改附件链接）。
- **变更一（倒排检索与高亮）**：持久化倒排索引，标题/正文/标签三字段分别建索引（等价表结构可，重启后仍在，可从笔记重建）；切词 NFKC+小写，CJK 连续段≥2 切相邻双字、长度1保留单字，拉丁字母/数字连续串为小写词，标点空白忽略；查询同切分并**去重**，多词 AND（每词至少在标题/正文/标签一个字段命中）；标题 > 标签 > 正文的字段权重，并考虑词频、长度归一、IDF 的综合 score；稳定排序 `score desc, updatedAt desc, id asc`；空/纯空白 query 返回旧列表形态 `updatedAt desc, id desc` 且 score=0；筛选 notebook/tag 可叠加且 tag 含全部后代；分页 limit/offset 稳定，响应含 total/hasMore；每条含 id,notebookId,notebookName,title,snippet,updatedAt,tags,score,matchedFields；索引随新建/编辑/删除/改标题/正文/设置标签/标签改名/移动/批量重命名同一事务同步（失败不留半更新）；UI 用 `<mark data-testid="search-hit">` 在标题/摘要高亮命中的原始文字，整段未连续出现可退回高亮命中双字，必须纯文本分段转义不得拼接未转义 HTML；编辑区 Markdown 原文逐字符不改；rebuild-search 可清空重建且结果幂等。
- **变更二（标签树与批量重命名）**：v1 标签无损迁为根级树（depth 0、parentId 空、path=自身名），子标签 path=父路径/子名，最大 4 层（depth0..3）；名称 trim 后不能为空、不能含 `/`、最长 80 字符（首尾空白去除）；同层名称唯一（等价 path 全局唯一）；循环父子拒绝；move-tag 改父级同步全子树 path/depth，超4层或冲突整次拒绝不改库，none 置根；筛选按标签 id 保存含全部后代；批量改名 tags 模式 items[{tagId,newName}] 与 path 模式 {mode:'path',fromPath,newName}；同时选祖先和后代最终路径一起重算；同批最终同层重名是冲突，同级交换若最终无重名可通过；预览纯读不写库，必须给 affectedNotes（distinct 含后代）、noteIds、changes 每项 fromPath/toPath、冲突列表（冲突码、相关 tagId/path，如 TAG_EXISTS/TAG_DEPTH/TAG_NOT_FOUND/TAG_NAME_INVALID），冲突整批不改并在**单一事务**应用，不得覆盖/合并已有标签。
- **变更三（Markdown/ZIP 导出）**：export-zip --note/--notes 至少一篇；ZIP 内 `notes/note-<id>.md` 精确 `# <标题>\n\n<正文>\n`（LF）；仅复制所导出笔记正文实际引用的附件，放 `attachments/<百分号编码文件名>`，正文所有 attachment://id 链接改写为相对 Markdown 的 `../attachments/...`；空格/括号等保留字符百分号编码；不同原名同内容可复用，同原名不同内容必须不冲突（如 stem-<sha256前8>.<ext>，再冲突追加 -2）；缺失附件正文保留 attachment:// 且导出成功，manifest.missing 列 noteId/attachmentId/reference；manifest 固定含 version=1、notes(id,title,file)、attachments(id,原name,file,sha256,noteIds)、missing；file 是 ZIP 实际相对路径，noteIds 是引用该附件的**所选**笔记 id 列表；不写时间戳，同输入稳定清单，不含未引用附件或未选中笔记；导出只读源库；旧 export-md 保持行为且不改附件链接。
- **变更四（数据库迁移）**：migrate-status 不改库，返回 currentVersion/targetVersion:2/pending（v1 非空可读待办数组，v2 空）；migrate --backup-dir 先做带时间戳 `.sqlite` 的 v1 完整备份（可被 SQLite 打开且 schema_version=1），再在**单个 SQLite 事务**中建 v2 结构、迁标签、附件摘要、建倒排索引、记版本；任何一步失败整体回滚原库为可用 v1、数据不变、备份不自动删除、错误给出恢复说明和备份位置；v2 再 migrate applied:false 且不改数据不新建备份；失败后重跑可从 v1 成功；不改变旧笔记 id/创建更新时间/标题/正文/笔记本、不改变标签 id/名与 note_tags 配对、不改变附件 id/原名/MIME/大小/内容；env YANTAI_MIGRATION_FAIL_AT=after-tags|after-attachments|after-index|before-commit 在阶段后抛 MIGRATION_FAULT 并完整回滚；启动时新库先按 v1 seed 再自动迁移、旧 v1 自动迁移（默认备份 YANTAI_BACKUP_DIR 或库同级 backups/），成功显示 `migration-banner`（data-version 实际 schema，文案含 v2），失败不丢数据并显示含备份文件名恢复提示。
- **变更五（原生菜单与快捷键）**：中文菜单顶层至少 文件/编辑/视图；文件含新建、保存、导出 ZIP，视图含聚焦搜索、切换标签面板，编辑使用系统 undo/redo/cut/copy/paste roles；五命令 id cmd-new/cmd-save/cmd-focusSearch/cmd-export/cmd-toggleTags； accelerator 分别 CommandOrControl+N/S/K/E/Shift+T；菜单点击/界面按钮/快捷键调用同一命令服务且同禁用态，快捷键由渲染层命令服务统一拦截（菜单 accelerator 可显示但不双触发）；焦点在搜索输入框时除 focusSearch 外四后台命令不可执行且对应菜单禁用；弹窗（导出、批量重命名、移动标签、设置）打开时五命令都不可执行且菜单禁用，导出进行中也全部禁用，按钮/快捷键/菜单禁用态一致；命令经白名单 IPC 主进程发到渲染层（如 app:command），preload 只暴露固定订阅/领域方法，无任意 invoke/send/任意通道。
- **错误契约**：CLI 成功 stdout 单行 `{"ok":true,"data":...}` exit 0；失败 stderr 单行 `{"ok":false,"error":{"code","message"}}` exit 非 0；常见码 NOTE_NOT_FOUND/NOTEBOOK_NOT_FOUND/TAG_NOT_FOUND/TAG_EXISTS/TAG_CYCLE/TAG_DEPTH/TAG_NAME_INVALID/ARG_INVALID/ARG_MISSING/MIGRATION_FAULT/MIGRATION_FAILED，语义必须对应（允许新增内部码）。路径参数均可相对/绝对，UTF-8。
- **性能基线**：10,000 条合成笔记（每条约 200 汉字、3 个标签），存在并行负载共享主机：首次建库+索引≤40s；重启打开同一库后单次搜索前20≤4s；增量编辑保存单条≤4s；阈值宽松上限，不以易抖动毫秒断言；记录实际耗时；重启不得丢结果；索引重建前后同一查询 id 集合与顺序一致；迁移/标签批量改名/笔记保存必须原子（失败后可查询、无半成品）。

## 2. 现行 106 项 eval 逐项审计结论

静态审计基准：`复核输入基线（独立输入副本）的 grader/tests/*.mjs` 全部 106 项定义（清单由 `node grader/run-grade.mjs --list` 输出核对，legacy 23 + change 83）。判定：`pass`=核心断言与契约一致且区分力足够；`weak`=可过但断言过松/覆盖偏窄/仅能行为近似；`gap`=漏掉 TASK 明确要求或关键断言缺失；`over-strict`=断言超出/违背契约或可能误判实现。

汇总：**106 tests；pass 65=65；gap 11；weak 30；over-strict 0**（审计判定，不是实际运行通过数）。逐套件计数见下表：

| 套件文件 | pass | gap | weak | over-strict |
|---|---:|---:|---:|---:|
| legacy v1-cli.mjs | 9 | 1 | 3 | 0 |
| legacy v1-ui.mjs | 2 | 1 | 3 | 0 |
| search.mjs | 6 | 4 | 5 | 0 |
| ui-search.mjs | 3 | 0 | 4 | 0 |
| tags.mjs | 12 | 3 | 1 | 0 |
| ui-tags.mjs | 3 | 0 | 2 | 0 |
| export.mjs | 10 | 0 | 2 | 0 |
| ui-export.mjs | 0 | 0 | 2 | 0 |
| migration.mjs | 10 | 1 | 3 | 0 |
| ui-migration.mjs | 2 | 0 | 1 | 0 |
| menu.mjs | 5 | 1 | 3 | 0 |
| security.mjs | 3 | 0 | 1 | 0 |


### v1-cli.mjs — legacy v1 CLI（13）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `v1.seed.defaults` | TASK §一、§四、§六（v1 旧功能全保留） | 默认 seed 生成确定性的 v1 库（3 笔记本 / 120 笔记 / 18 标签 / 30 附件） | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.info.counts-and-schema` | TASK §一、§四、§六（v1 旧功能全保留） | info 返回 v1 的计数与 schema 版本 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.seed.nonempty-error` | TASK §一、§四、§六（v1 旧功能全保留） | 对非空库再次 seed 必须失败且不改动数据 | **pass** | non-empty seed 报错、notes/schema 不变；未验 error schema/DB 字节，旧回归可接受。 |
| `v1.notes.get-note` | TASK §一、§四、§六（v1 旧功能全保留） | get-note 返回种子中的关键样例与附件 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.notes.create-update-delete` | TASK §一、§四、§六（v1 旧功能全保留） | 新建/更新/设置标签/删除笔记的旧行为 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.list-notes.legacy-paging` | TASK §一、§四、§六（v1 旧功能全保留） | list-notes 旧列表形态的 limit/offset 与排序 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.list-notes.tag-filter` | TASK §一、§四、§六（v1 旧功能全保留） | list-notes 按扁平标签筛选与 noteCount 一致 | **pass** | tag1 全量 limit1000、total 与 noteCount 一致、前5校验标签、无重复；前5而非全部（与 v1 ui 互补）。 |
| `v1.tags.seed-list` | TASK §一、§四、§六（v1 旧功能全保留） | list-tags 返回 18 个旧标签且稳定排序 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.attachments.import-get` | TASK §一、§四、§六（v1 旧功能全保留） | import-attachment 与 get-note 附件内容往返 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.export-md.single` | TASK §一、§四、§六（v1 旧功能全保留） | export-md 单篇导出保持旧行为与字面量正文 | **weak** | 导出存在、含标题/正文关键词/保留 attachment://、note4 字面 script；未精确旧 Markdown 格式或附件链接完整保留。 |
| `v1.settings.get` | TASK §一、§四、§六（v1 旧功能全保留） | get-settings 继续可用 | **gap** | 只断言 get-settings 返回非空对象；完全未测 save-settings、theme/fontSize 读写与持久化（TASK §一/§四要求旧功能保存主题字号）。必须补（F-07）。 |
| `v1.cli.error-contract` | TASK §一、§四、§六（v1 旧功能全保留） | CLI 失败时 stderr JSON、非零退出与常见错误码 | **weak** | get-note 缺 id 用 expectStderrJson；缺参数/unknown/非法数字依赖 t.err 默认接受 stdout、未查 stdout 为空/单行；错误码对缺参数允许两种（合理）；已通过 context 补丁要求默认 stderr。 |
| `v1.seed-samples` | TASK §一、§四、§六（v1 旧功能全保留） | seed-samples 默认生成 6 份不同的 v1 小样本 | **weak** | 显式 --count 6，未测默认值；只验 6 path/summary/schema1/notes>=20/getNote1 title，titles.size>=1 允许 6 样本内容相同；distinct seed 仅在 summary.seed 存在时检查。已补丁移除 --count 测默认 6；建议补内容/种子差异（F-16）。 |

### v1-ui.mjs — legacy v1 UI（6）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `v1.ui.launch-and-title` | TASK §一、§三 UI 钩子、§六（v1 旧 UI 回归） | 真实 Electron 窗口启动、固定标题与旧笔记列表 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.ui.edit-save` | TASK §一、§三 UI 钩子、§六（v1 旧 UI 回归） | Electron 中打开笔记、编辑正文并保存到数据库 | **pass** | 核心断言与本条预期一致，判定力足够；无必须修项。 |
| `v1.ui.create-delete` | TASK §一、§三 UI 钩子、§六（v1 旧 UI 回归） | Electron 中新建笔记、保存、搜索并删除 | **weak** | 创建/搜索/删除/关闭后 count 断言 notes<=120；删除未生效剩 121 可被拒，但误删其它笔记到 119 会漏过。已补丁 assertEqual(120)。 |
| `v1.ui.tag-filter` | TASK §一、§三 UI 钩子、§六（v1 旧 UI 回归） | Electron 标签面板按旧标签筛选笔记 | **weak** | CLI tag1 期望集合非空；UI 只验 visible 非空且 ⊆ expected、length<=expected；未要求应显示的笔记实际全出现（pagination 限制下可接受，但应至少验证非首屏样例或全量等于）。 |
| `v1.ui.attachment-preview` | TASK §一、§三 UI 钩子、§六（v1 旧 UI 回归） | Electron attachment-preview-<id> 预览导入的附件 | **weak** | 预览元素可见并拼接 textContent/attributes/media；正则 /attachment/i 会匹配 data-testid=attachment-preview-* 属性导致断言恒真。已补丁移除 attachment 关键词，保留 name/content/data:/blob:/https?。 |
| `v1.ui.settings-modal` | TASK §一、§三 UI 钩子、§六（v1 旧 UI 回归） | Electron 设置弹窗可打开并关闭 | **gap** | 只验设置弹窗可见、controls>0、可关闭；未验 theme/fontSize 读取/保存生效和关闭（旧功能保存主题与字号设置）。 |

### search.mjs — search CLI（15）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `search.empty-query-legacy` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 空 query 复用旧列表形态与排序，分页 total/hasMore 正确 | **pass** | 断言空 query ids 与 list-notes 一致，且 total/limit/offset/hasMore、score=0、旧排序、无重叠；未测空 query 叠加 tag/notebook 分页，建议后续补。 |
| `search.whitespace-query-legacy` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 只含空白的 query 与空 query 完全一致 | **weak** | 原测试只断言 ids/total/score=0，未比较 limit/offset/hasMore 与完整 items；已补丁为与空 query 完整响应一致。 |
| `search.response-shape` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | search 响应字段、score、matchedFields 与 snippet 约定 | **pass** | 9 个笔记字段与 5 个响应字段齐全、score>0、排序检查均有；未验 score 公式（见 F-10）。 |
| `search.tokenize.cjk-bigram` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 中文连续片段切成相邻双字词，单字保留，标点忽略 | **gap** | 只验 知识库 命中、知识 库 不命中、单字 库；未验重叠双字/标点边界，查询去重由 F-03 补丁覆盖。 |
| `search.tokenize.latin-normalize` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | NFKC、小写与拉丁/数字串切词 | **weak** | 全角 ＡＢＣ１２３→abc123、大小写、标点均有；未验拉丁/数字连续串边界（abc123 vs abc 123 vs abc1234）的区分。 |
| `search.and-semantics` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 多词查询是 AND，词可分布在标题与正文 | **pass** | 三造词证明 AND、跨字段、无重复；较强。 |
| `search.ranking.title-above-body` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 标题命中相关度高于仅正文命中（同长度同词频） | **weak** | 只证同长度同词频标题>正文；未证标签权重介于两者、词频/长度归一/IDF；探针显示 reference 满足三项但测试无法区分特判（F-10）。 |
| `search.matched-fields` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | matchedFields 区分 title / body / tag，标签字段可独立命中 | **weak** | 只验 matchedFields 某项字符串 includes(title/body/tag)；未验同名跨字段命中、精确字段名与去重。 |
| `search.filters.notebook-tag-descendants` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 笔记本/标签筛选可叠加，标签筛选包含全部后代 | **pass** | 全量/笔记本/根/子/组合/分页 total/hasMore/list-notes --query 对照齐全；强。 |
| `search.pagination` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | search 分页 limit/offset 稳定、无重复、hasMore 与 total 正确 | **pass** | 5 样本、分页拼接等于全序、无重复、越界空；强。 |
| `search.persist-across-processes` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 索引跨进程/重启持久化，无需每次重建 | **weak** | 每次 CLI 是独立进程，但仅夹 info/listTags 再搜，未显式重建/清理索引；黑盒难区分每次重建与持久化，名称偏强（可接受限制）。 |
| `search.sync.create-update-delete` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 新建/改标题/改正文/删除在同一流程内同步索引 | **pass** | 新建/改名旧词消失/改正文/改标题保正文/删除均有；未验失败回滚（F-21）。 |
| `search.sync.tags` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | 设置标签、批量改名/移动后标签索引与查询同步 | **gap** | 测试名含移动但代码从未调用 move-tag（moved 只是再搜新名）；仅覆盖 set-note-tags/批量改名。已补丁调用 move-tag 并验证移动后名称/关联。 |
| `search.rebuild-idempotent` | TASK §二变更一 1-7、§四 search/rebuild-search 契约 | rebuild-search 清空重建，结果与计数幂等 | **gap** | 只验 indexed>0 且两次相同、结果/score 不变；未验真正清空旧索引、多关键词与删除后重建计数；黑盒无法识别索引表结构。 |
| `search.performance` | TASK §二变更一 1-7、§四 search/rebuild-search 契约；§五性能基线 | 10,000 条笔记的建库/索引、重启查询与增量保存耗时在宽松上限内 | **gap** | 样本不符 TASK §五（200 汉字、3 标签），探针实测正文 68–97 字、2 标签；仅测一次、无并行负载与显式重开控制，update 计时不含 getNote 读取。已补丁在计时前断言样本形态（当前 reference 将因此失败，属实现/种子形态问题，见 F-01）。 |

### ui-search.mjs — ui-search（7）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `ui.search.basic-highlight` | TASK §二变更一 6、§三搜索 UI 钩子 | 结果卡片使用 search-result-title/snippet 与 mark[data-testid=search-hit] 高亮原始文字 | **weak** | 标题 mark 真标签与文字集合、title 原文、snippet 非空不含 attachment:// 均可；未验 snippet 高亮/跨字段与全部命中。 |
| `ui.search.escape-xss` | TASK §二变更一 6、§三搜索 UI 钩子 | 高亮按纯文本转义，<script> 字面量不执行也不注入 DOM | **pass** | 强：无 script 节点、字面 script 保留、&lt;、mark 原大小写、flag undefined。 |
| `ui.search.bigram-fallback` | TASK §二变更一 6、§三搜索 UI 钩子 | 查询片段未连续出现时退回高亮命中的双字词 | **weak** | 只要求至少一个 mark 且每个只能是 知识/识库；未要求两个命中双字均高亮；snippet 等于正文合理。 |
| `ui.search.editor-unchanged` | TASK §二变更一 6、§三搜索 UI 钩子 | 高亮不改编辑区 Markdown 原文，打开笔记后 note-body 与数据库逐字符一致 | **pass** | note1/note4 title/body 逐字符等于 DB 且 script 未执行；强。 |
| `ui.search.empty-restores-list` | TASK §二变更一 6、§三搜索 UI 钩子 | 清空搜索恢复未过滤旧列表，search-hit 消失 | **pass** | marks 归零、出现非命中 id、可见是空查询全量子集且含非命中；未验完整集合/顺序（如 UI 分页合理）。 |
| `ui.search.nfkc-case` | TASK §二变更一 6、§三搜索 UI 钩子 | 查询做 NFKC 与大小写归一，高亮仍显示原始文字 | **weak** | title 原文与 mark 原大小写断言强；全角查询后 snippet 仅 typeof string（空串也过），已补丁要求非空。 |
| `ui.search.and-query` | TASK §二变更一 6、§三搜索 UI 钩子 | 多词 AND 查询与无结果状态（Electron UI） | **weak** | 只断言 note1 可见与 title mark>0、无结果无 mark；未验 索引 词高亮或 snippet/双词来源；较弱。 |

### tags.mjs — tags CLI（16）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `tags.v1-migrated-flat` | TASK §二变更二 1-6、§四标签契约 | v1 扁平标签无损迁为根级树（depth 0、parentId 空、path=name） | **gap** | 字段/root/depth/path/noteCount 类型与 tag1 技术/tag18 健康；未逐项核对 18 名称及 noteCount 配对（v1.tags.seed-list 补名称，noteCount 配对仍弱）。 |
| `tags.create.tree-and-depth` | TASK §二变更二 1-6、§四标签契约 | 新建根/子标签生成 path 与 depth，最多 4 层（depth 0..3） | **pass** | 四层 path/depth、第五层 TAG_DEPTH 且不改库、全局唯一；强。 |
| `tags.create.validation` | TASK §二变更二 1-6、§四标签契约 | 标签名校验（空、斜杠、80 字符、去空白、同层唯一、父级不存在） | **pass** | 空/空白/斜杠/81/重名/父不存在错误码、80 允许、trim、跨层同名、同层重复均有；拒绝后只验 tags 长度不变。 |
| `tags.move.subtree-and-associations` | TASK §二变更二 1-6、§四标签契约 | move-tag 调整父级后自己与全部后代的 path/depth 一起更新，关联不丢 | **pass** | 子树 path/depth/parentId、n1/n2 关联、list-notes --tag 含后代、none 置根；较强（未逐字段对比全 tags 快照）。 |
| `tags.move.validation` | TASK §二变更二 1-6、§四标签契约 | move-tag 拒绝循环、超深、冲突、不存在的父级且不改库 | **pass** | self/parent/grandchild 循环、超深、冲突、不存在均精确码并前后五字段 tags 快照；强（关联/索引未比对）。 |
| `tags.list.consistency` | TASK §二变更二 1-6、§四标签契约 | list-tags 字段一致：path/depth/parentId 与稳定排序 | **pass** | 逐字段约束、path/depth/parent 关系、全 path 唯一、leaf noteCount/ listNotes total/重复顺序；强。 |
| `tags.preview.tags-mode` | TASK §二变更二 1-6、§四标签契约 | 预览（所选标签模式）统计受影响笔记数、fromPath/toPath 与冲突，且 applied:false | **gap** | 验 applied:false、affectedNotes 3、noteIds exact、首条 change、conflicts[]、两次预览 JSON 相等、未写库；未验后代 change。已补丁断言 预览旧/预览子→预览新/预览子（探针显示 reference 返回 3 条 changes）。 |
| `tags.preview.path-mode` | TASK §二变更二 1-6、§四标签契约 | 预览（路径前缀模式）解析 fromPath 并列出后代变化与 TAG_NOT_FOUND | **gap** | 验 root fromPath/toPath、affectedNotes 2/noteIds、missing/invalid/exists 冲突；未验后代 change。已补丁要求 路径旧/路径子/路径孙→路径旧/路径新/路径孙。 |
| `tags.preview.no-write` | TASK §二变更二 1-6、§四标签契约 | 预览不得写库（标签、笔记、数据库文件均不变） | **pass** | 标签/笔记 JSON 与 db 目录 sha 快照前后一致，含冲突预览；强。 |
| `tags.bulk.tags-mode` | TASK §二变更二 1-6、§四标签契约 | 批量重命名（所选标签模式）在单事务内应用并同步后代路径 | **pass** | 三项批量改名、后代 path 跟随、关联保持、旧 child id 过滤仍命中、changes 三 toPath；单事务黑盒不可直接注入失败（限制）。 |
| `tags.bulk.path-mode` | TASK §二变更二 1-6、§四标签契约 | 批量重命名（路径前缀模式）应用并更新后代与关联 | **pass** | 路径模式更新子树与关联、未选父不变、再改根全树更新；强。 |
| `tags.bulk.ancestor-descendant` | TASK §二变更二 1-6、§四标签契约 | 同时选中祖先与后代时最终路径一起重算（两种输入顺序） | **pass** | 两种输入顺序最终路径重算与 changes 断言，关联保持；强。 |
| `tags.bulk.swap` | TASK §二变更二 1-6、§四标签契约 | 交换两个同级标签名称在最终无重名时可通过 | **weak** | 根级与同级交换 applied/conflicts[]/name/path 断言；未验带后代祖先交换的最终路径与 affected。 |
| `tags.bulk.conflicts-and-atomic` | TASK §二变更二 1-6、§四标签契约 | 批量重命名冲突（最终重名/已有/非法/不存在）整批不改并列冲突 | **pass** | 多种冲突码（重复终名/已存在/非法/空/缺标签/祖先子项同时改/缺路径/路径重复）applied:false 与冲突详情格式、标签/笔记快照不变；强（事务性见限制）。 |
| `tags.bulk.affected-notes-distinct` | TASK §二变更二 1-6、§四标签契约 | affectedNotes/noteIds 按 distinct 笔记计数（含全部后代） | **pass** | 4 distinct、noteIds 精确、多标签去重、child 3；强。 |
| `tags.filter.descendants-notes` | TASK §二变更二 1-6、§四标签契约 | 按标签筛选笔记包含全部后代（list-notes --tag） | **pass** | root/child/grand/combo notebook ids 与 total 3；强。 |

### ui-tags.mjs — ui-tags（5）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `ui.tags.panel-create` | TASK §二变更二、§三标签 UI 钩子 | 标签面板钩子完整，可通过 UI 新建子标签 | **pass** | 真实 UI toggle/填写/选择父级/提交→DB path 技术/名、row 显示名与父、depth1；未验错误分支。 |
| `ui.tags.move` | TASK §二变更二、§三标签 UI 钩子 | 移动标签弹窗确认后更新父子关系与 path | **pass** | 真实 UI 打开弹窗/选父/确认→DB parent/path、弹窗隐藏、行名与父显示、原 root 保持；未验后代同步（CLI 已测）与弹窗打开时命令禁用（F-05）。 |
| `ui.tags.bulk-preview-apply` | TASK §二变更二、§三标签 UI 钩子 | 批量重命名弹窗：预览显示受影响笔记数，无冲突时应用并刷新 | **weak** | 未预览禁用、预览后 apply 启用、应用后 DB path 重算与刷新均有；bulk-affected 仅 /2/ 可匹配 120 等文本，已补丁为独立数字 2；未验 UI changes/noteIds 显示。 |
| `ui.tags.bulk-conflict-disables-apply` | TASK §二变更二、§三标签 UI 钩子 | 批量重命名冲突时列出冲突、禁用应用按钮且不改库 | **weak** | 冲突文本正则宽松且仅验 tags 快照未验 notes/冲突详情 tagId/path；冲突后 apply 禁用已验。 |
| `ui.tags.filter-descendants` | TASK §二变更二、§三标签 UI 钩子 | 标签面板筛选包含后代标签的笔记（Electron UI） | **pass** | root/child 筛选仅含 API 对应集合且必含后代标签笔记；强。 |

### export.mjs — export CLI（12）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `export.zip.structure-and-manifest` | TASK §二变更三 1-7、§四 export-zip 契约 | ZIP 结构、notes/attachments 命名与 manifest 固定字段 | **weak** | ZIP 结构/manifest 字段/精确 md/附件字节/未引用排除均有；noteIds 仅 includes(selected) 未验精确列表（见 F-14）。 |
| `export.zip.markdown-format` | TASK §二变更三 1-7、§四 export-zip 契约 | 笔记 Markdown 固定为 # 标题 /  / 正文 /  且仅用 LF | **pass** | 标题含 #[]、多行加粗列表字面量、精确 LF 内容、无 CR、无附件导出成功；强。 |
| `export.zip.attachment-links-encoding` | TASK §二变更三 1-7、§四 export-zip 契约 | 附件文件名的空格/括号/#/?/% 百分号编码，Markdown 链接同步使用相对路径 | **pass** | 空格括号 #?% 三附件、% 编码可解码回原名、链接与 manifest 一致；强。 |
| `export.zip.reuse-same-content` | TASK §二变更三 1-7、§四 export-zip 契约 | 不同原始文件名引用相同内容时链接/清单一致（可复用同一文件） | **pass** | 允许复用或复制两份，两个 att 条目 sha 相同且各自链接/内容一致；与契约“可复用”相容，合理。 |
| `export.zip.collision-disambiguation` | TASK §二变更三 1-7、§四 export-zip 契约 | 同名不同内容生成不冲突文件名，且 md 链接指向正确内容 | **pass** | 同名不同内容 3 att 固定 sha/字节/链接映射与碰撞文件处理；强。 |
| `export.zip.missing-attachment` | TASK §二变更三 1-7、§四 export-zip 契约 | 缺失附件不丢链：保留 attachment://、导出成功并写入 manifest.missing | **pass** | 保留两个 attachment://、valid 改写、manifest.missing 两元数据、仅有效附件入 ZIP；result.missing 内容未核（F-20）。 |
| `export.zip.only-referenced-and-selected` | TASK §二变更三 1-7、§四 export-zip 契约 | 仅导出选中笔记与被引用附件（含跨笔记引用、排除未引用附件） | **weak** | 仅导出 selected 笔记与其引用附件、排除未引用、跨笔记附件按 selected 引用导出；crossEntry.noteIds 原仅 includes(selected)，已补丁为 exact [selected] 且不含 other。 |
| `export.zip.manifest-deterministic` | TASK §二变更三 1-7、§四 export-zip 契约 | 同一输入重复导出 manifest 与内容稳定，不写时间戳 | **pass** | 两次导出间新增无关笔记，文件集合/每 entry sha/manifest 文本相同且无时间戳字段；较强（未比 ZIP 字节，契约仅要求稳定清单）。 |
| `export.zip.readonly-source` | TASK §二变更三 1-7、§四 export-zip 契约 | 导出只读源库：数据库文件、笔记正文、标签与附件记录前后一致 | **pass** | 导出前后 db 目录 sha 与 info/note/tags JSON 一致，相对 out 可写；强。 |
| `export.zip.multiple-notes` | TASK §二变更三 1-7、§四 export-zip 契约 | export-zip --notes 多选导出 | **pass** | 两选中笔记 manifest exact、无第三笔记、附件 a1/a2 exact、链接全改写；强。 |
| `export.zip.requires-note` | TASK §二变更三 1-7、§四 export-zip 契约 | export-zip 没有任何选中笔记时报错 | **pass** | 无 note/empty notes 报错且无 zip；强。 |
| `export.zip.note-not-found` | TASK §二变更三 1-7、§四 export-zip 契约 | export-zip 选中不存在的笔记返回 NOTE_NOT_FOUND | **pass** | 不存在 note 报 NOTE_NOT_FOUND；强。 |

### ui-export.mjs — ui-export（2）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `ui.export.default-current-and-cancel` | TASK §二变更三 1-5、§三导出 UI 钩子 | 导出弹窗默认勾选当前笔记，取消关闭弹窗且不写文件 | **weak** | 真实 UI 默认当前笔记 checked、其余 unchecked、取消关闭弹窗且无 zip；仅在 YANTAI_EXPORT_DIR 已设分支，未测系统保存框取消后保持弹窗（F-06）。 |
| `ui.export.multiselect-zip` | TASK §二变更三 1-5、§三导出 UI 钩子 | 导出弹窗多选后确认，直接写入 YANTAI_EXPORT_DIR 的时间戳 .zip | **weak** | 多选→确认→写入 YANTAI_EXPORT_DIR 时间戳 zip、manifest 三笔记 exact、md 精确、关后无额外 zip；未测导出进行中五命令禁用与保存框分支（F-05/F-06）。 |

### migration.mjs — migration CLI（14）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `migrate.status.v1-no-write` | TASK §二变更四 1-6、§四 migrate 契约 | migrate-status 在 v1 返回待办且不写库 | **pass** | pending 非空、schema/info/db 目录快照前后一致；强。 |
| `migrate.status.v2` | TASK §二变更四 1-6、§四 migrate 契约 | migrate-status 在 v2 返回 current=2 且 pending 为空 | **pass** | seedV2 后 current2 target2 pending[]；强。 |
| `migrate.backup.valid-v1` | TASK §二变更四 1-6、§四 migrate 契约 | migrate 先生成带时间戳的 .sqlite 备份，备份可打开且 schema=1 | **weak** | 备份 1 个 .sqlite 带 6 位时间戳、backupPath 一致、备份 status v1/info 120/18/30/getNote1；未直接以 SQLite 打开校验 schema_version，但通过 CLI 可打开。 |
| `migrate.success-and-tags` | TASK §二变更四 1-6、§四 migrate 契约 | migrate 返回 from/to/applied/items，旧扁平标签迁为根级 | **gap** | from/to/applied/items/backupPath；18 tags 全 root depth0 path=name、tag1 技术、status2 pending[]；未逐项核对 18 名称与 note_tags 关联（data-preserved 另有 fixture）。 |
| `migrate.data-preserved` | TASK §二变更四 1-6、§四 migrate 契约 | 迁移保留旧笔记 id/时间/标题/正文/笔记本、标签配对与附件内容 | **weak** | fixture 自定义 note2 接受/附件 dataBase64、note1/4 核心与 tags 全量 id/name/noteCount、listNotes 全 id 顺序与 info 计数；较强但只覆盖指定笔记。 |
| `migrate.index-built` | TASK §二变更四 1-6、§四 migrate 契约 | 迁移为已有笔记建立倒排索引，迁移后无需重建即可查询 | **pass** | 种子关键词迁移后无需 rebuild 命中（知识库/迁移演练记录/高亮与转义）、rebuild 前后 ids 顺序同；强。 |
| `migrate.idempotent` | TASK §二变更四 1-6、§四 migrate 契约 | v2 库再次 migrate 返回 applied:false，不改数据、不新建备份 | **pass** | seedV2 再 migrate applied:false/from2/to2、backup 不新增、snapshot 与 db 目录字节相同；强。 |
| `migrate.fault.before-commit` | TASK §二变更四 1-6、§四 migrate 契约 | 故障注入 before-commit：抛出 MIGRATION_FAULT 并完整回滚为 v1 | **pass** | 四阶段共用 helper：MIGRATION_FAULT 非空 message、前后快照完全同、schema 1、备份 1 个可读；阶段是否真实到达不可黑盒验证（F-21）。 |
| `migrate.fault.after-tags` | TASK §二变更四 1-6、§四 migrate 契约 | 故障注入 after-tags：抛出 MIGRATION_FAULT 并完整回滚为 v1 | **pass** | 同上 helper；未证 after-tags 阶段被触发。 |
| `migrate.fault.after-attachments` | TASK §二变更四 1-6、§四 migrate 契约 | 故障注入 after-attachments：抛出 MIGRATION_FAULT 并完整回滚为 v1 | **pass** | 同上 helper；未证阶段触发。 |
| `migrate.fault.after-index` | TASK §二变更四 1-6、§四 migrate 契约 | 故障注入 after-index：抛出 MIGRATION_FAULT 并完整回滚为 v1 | **pass** | 同上 helper；未证阶段触发。 |
| `migrate.fault.recovery-rerun` | TASK §二变更四 1-6、§四 migrate 契约 | 故障失败后修复条件重跑可从 v1 正常迁移，旧备份保留 | **pass** | after-index 故障→备份1/schema1→无 env 重跑成功、备份2 旧保留、数据计数/核心保持；强。 |
| `migrate.fault.message-and-backup` | TASK §二变更四 1-6、§四 migrate 契约 | 失败错误信息包含恢复说明与备份位置，备份可正常打开 | **pass** | message+error JSON 含备份 basename 或目录、恢复关键词、备份可读 status v1 pending 非空、live schema1；强。 |
| `migrate.samples.all` | TASK §二变更四 1-6、§四 migrate 契约 | seed-samples 的 6 份不同种子 v1 旧库都能迁移并保真 | **weak** | 显式 --count 6 的六样本逐一迁移保留 note1/listIds/tags/计数；未验六样本内容不同（探针显示 reference seed 9001..9006、note 数 20..30 不同），依赖 --count。 |

### ui-migration.mjs — ui-migration（3）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `ui.migrate.v1-auto-banner` | TASK §二变更四 6、§三迁移 UI 钩子 | 已有 v1 库启动时自动迁移并显示 data-version=2 的 migration-banner | **pass** | 真实启动 v1→banner 可见 data-version=2 文案 v2→自动迁 schema2、backup>0 且 backup schema1、close 后持久、note1 可读；强。 |
| `ui.migrate.new-db-seed` | TASK §二变更四 6、§三迁移 UI 钩子 | 新库启动时先按 v1 种子创建再自动迁移到 v2，并显示状态条 | **weak** | 空库启动→banner v2、data-version2、DB schema2、120/18/30/3、关后 schema2；未断言启动过程确有 v1 中间态（不可观测，可接受）。 |
| `ui.migrate.failure-hint` | TASK §二变更四 6、§三迁移 UI 钩子 | 启动迁移失败时不丢数据，界面显示带备份文件名的恢复提示 | **pass** | before-commit 失败：backup 存在、body 含 basename 与恢复/备份词、flag 未执行、live/backup schema1、关后 v1、120 笔记与 note1 可读；强。 |

### menu.mjs — menu（9）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `menu.structure-and-labels` | TASK §二变更五 1-4、§三命令禁用态 | 中文原生菜单顶层含 文件/编辑/视图，子项与角色正确 | **weak** | 顶层 文件/编辑/视图、5 id、label 关键词、new/save/export 在文件、focus/toggle 在视图、全局含 undo/redo/cut/copy/paste；未断言这些 role 位于编辑菜单下。 |
| `menu.accelerators` | TASK §二变更五 1-4、§三命令禁用态 | 五个命令菜单项的加速键与固定 id 一致 | **pass** | 五 id 唯一且 accelerator 归一化精确匹配；强（未直接验证真实按键无重复，shortcuts-basic 以 count 防双触发）。 |
| `menu.default-enabled` | TASK §二变更五 1-4、§三命令禁用态 | 无上下文限制时五个命令默认可用 | **pass** | 打开 note1 点 title 后五菜单 true、三按钮 enabled；强。 |
| `menu.disabled-on-search-focus` | TASK §二变更五 1-4、§三命令禁用态 | 焦点在搜索框时四个后台命令菜单与按钮禁用，focusSearch 可用，失焦恢复 | **pass** | 搜索聚焦→4 菜单禁用/focusSearch 可用、4 按钮禁用；失焦→菜单恢复、按钮恢复含 dirty save；强。 |
| `menu.disabled-on-modals` | TASK §二变更五 1-4、§三命令禁用态 | 设置与导出弹窗打开时五个命令菜单与按钮都禁用，关闭后恢复 | **gap** | 只测设置与导出弹窗打开→五菜单与四按钮禁用、关闭恢复；完全未测批量重命名弹窗、移动标签弹窗与导出进行中（TASK §二变更五4 明确列举）。必须新增（F-05）。 |
| `menu.shortcuts-basic` | TASK §二变更五 1-4、§三命令禁用态 | Ctrl+K 聚焦搜索、Ctrl+Shift+T 切换标签面板、Ctrl+E 打开导出、Ctrl+N 新建（仅一次） | **weak** | Ctrl+K 聚焦、Ctrl+Shift+T 翻转、Ctrl+E 导出、Ctrl+N 仅增 1 防双触发、Ctrl+S 另测；仅 Control 修饰符（Windows 目标可接受），未测输入区快捷键拦截范围。 |
| `menu.shortcut-save` | TASK §二变更五 1-4、§三命令禁用态 | Ctrl+S 保存当前编辑内容到数据库 | **pass** | Ctrl+S 持久 title 且 body 不变、关后保持；强。 |
| `menu.blocked-in-search` | TASK §二变更五 1-4、§三命令禁用态 | 搜索框聚焦时快捷键与菜单点击都不能执行后台命令 | **pass** | 搜索聚焦下 Ctrl+S/N/E/Shift+T 后 DB/模态/面板不变，且直接 item.click cmd-new/cmd-export 也被守卫；强（未测 cmd-save/toggle 菜单点击）。 |
| `menu.click-invokes-commands` | TASK §二变更五 1-4、§三命令禁用态 | 菜单点击与快捷键/按钮走同一命令：新建、聚焦搜索、切换标签面板、导出 | **weak** | 菜单点击 new/focusSearch/toggle/export 均有行为断言且防双触发；未测 cmd-save 菜单点击；菜单-按钮-快捷键同一服务只能行为等价验证。 |

### security.mjs — security legacy（4）

| Test ID | 契约依据 | 预期 | 审计判定 | 说明与建议 |
|---|---|---|---|---|
| `security.window-title` | TASK §一窗口安全、§二变更五 5 | 窗口标题固定为「砚台 · 离线知识库」 | **pass** | 双处标题断言一致；强。 |
| `security.webpreferences` | TASK §一窗口安全、§二变更五 5 | BrowserWindow 启用 contextIsolation 且禁用 nodeIntegration | **pass** | contextIsolation true、nodeIntegration false、worker/subframe 非 true；sandbox 字段已读取但未断言，属可选。 |
| `security.no-node-globals` | TASK §一窗口安全、§二变更五 5 | 渲染层不暴露 require/process/Buffer/module | **pass** | 7 个 globals undefined；强。 |
| `security.no-arbitrary-ipc` | TASK §一窗口安全、§二变更五 5 | preload 不暴露通用 invoke/send 或任意 IPC 通道 | **weak** | 检测 ipcRenderer/require undefined、window 对象 invoke+send/名字含 ipc/electron/api/bridge 的泛化；漏掉 window.foo.invoke 且名字不含关键词，未验白名单通道/固定方法名。已补丁检测任意 window props 上 invoke/send/sendSync。 |


## 3. 性能与交互专项复核

### 3.1 性能（变更一/§五）

- **现行测量方式**：`search.performance`（serial）t0→seedDb(10000,18,30,18845)→migrateDb→t1 得 seed+index 耗时；然后 q0→search('数据',limit20,offset0)→q1 得查询耗时；再 u0→`updateNote(t,db,1,{body:(await getNote(t,db,1)).body + '\n增量保存性能测试'})`→u1 得 update 耗时；最后 search('增量保存性能测试') 含 id1；断言 indexMs<=40000、queryMs<=4000、updateMs<=4000。
- **问题**：
  1. 样本形态不符 TASK §五“约200汉字、3标签”。黑盒 probe-perf 对 reference seed10k→migrate 后抽样 get-note：id1 titleLen7/bodyLen97/tags2；id95 titleLen13/bodyLen68/tags2；id500 titleLen14/bodyLen69/tags2；id9999 titleLen15/bodyLen69/tags2。属明显偏轻样本，性能上限验收不足。
  2. 每项只测一次，无多次中位数/预热；但 TASK 明确阈值宽松上限、不使用易抖动毫秒断言，单次宽松上限本身可接受；关键是样本形态与是否真正覆盖“重启打开同一库后查询 + 并行负载”。
  3. 查询在 seed+migrate 后的新 CLI 进程中执行（每次 spawn 新 Node 进程），无残留进程内缓存，形式上满足“重新打开”；但测试未显式先关闭/重启数据库连接后测量，只能依赖进程隔离；没有模拟并行主机负载。
  4. update 计时从 u0 开始，内部等待 getNote 读取旧正文计入 updateMs（先 `await getNote` 再拼字符串），严格说包含读取；而每次调用还包含 Node 启动和 CLI JSON 解析；阈值宽松可接受。
  5. 探针实测（reference 预构建 CLI）：seed 1063ms + migrate 31495ms ≈ 32.56s（<=40s）；search '数据' 646ms（<=4s，total1960，items20）；update 460ms（<=4s）；之后 search 增量词 521ms 可见 id1。**这只能证明参考实现于该偏轻样本在上限内，不能证明符合契约样本（200汉字/3标签）与共享并行负载下同样达标。**
- **结论**：F-01（high，必须修样本形态或明确性能结论）。已在 `reviewer-patch/grader/tests/search.mjs` 计时前加入样本形态断言（对 note1/95/500/9999：CJK 字符数>=160、tags===3），拒绝偏轻样本。此补丁**不修改**阈值，保留 TASK 宽松上限；当前 reference seed 形态不满足，补丁会暴露实现/种子缺陷，需交付实现侧修 seed 生成或测试形态，而不是放宽断言。

### 3.2 UI / 真实 Electron 交互

- **真实窗口**：grader/lib/electron.mjs 用 `playwright-core` `_electron.launch({executablePath, args:[workspaceDir], env, timeout})` 启动真实 Electron 应用并取 `firstWindow()`；不是浏览器假壳。菜单检查通过 `app.evaluate` 在主进程读 `Menu.getApplicationMenu()` 的 id/label/accelerator/enabled/role/visible/submenu；`clickMenuItem` 直接调用 menu item.click，能验证程序化点击禁用项时的守卫；快捷键通过 Playwright `page.keyboard.press('Control+…')` 真实发到 renderer。
- **已有覆盖**：真实窗口启动/固定标题/旧笔记列表（v1.ui.launch-and-title、security.window-title）；搜索高亮/转义/双字回退/编辑区不变/XSS/空查询恢复/AND（ui-search 7 项）；标签面板 UI 新建/移动/批量重命名/冲突禁用/后代筛选（ui-tags 5 项）；导出弹窗默认勾选/取消/多选写 YANTAI_EXPORT_DIR ZIP（ui-export 2 项）；迁移成功 banner/新库/失败提示（ui-migration 3 项）；菜单结构/加速键/默认启用/搜索聚焦禁用与失焦恢复/设置与导出弹窗禁用/快捷键基础+保存/搜索框阻止快捷键和程序化菜单点击/菜单点击触发命令（menu 9 项）；security 4 项。
- **未覆盖或过松（必须修/缺口的依据）**：
  - F-05（high/gap）：TASK §二变更五4 明确列弹窗“导出、批量重命名、移动标签、设置”四种打开时五命令都不可执行且菜单禁用，及**导出进行中**也全部禁用。现行 `menu.disabled-on-modals` 只测 `settings-modal` 与 `export-modal` 打开；**完全未测 `bulk-rename-modal`、`tag-move-modal` 打开时的禁用；也未测导出确认后的进行中状态**（仅确认前默认 selection）。ui.tags.move 只测成功移动后 DB/path/UI；ui.tags.bulk-preview-apply 未验 modal 打开菜单/按钮禁用。
  - F-06（medium/weak）：`ui.export.default-current-and-cancel` 测试的是 `export-cancel` 关闭弹窗且不发 ZIP（已设 YANTAI_EXPORT_DIR）；**未测 TASK §三“未设置 YANTAI_EXPORT_DIR 时确认导出打开系统保存框、取消保存框则保持弹窗”**。当前测试环境 context 始终设了 YANTAI_EXPORT_DIR（lib/context.mjs baseEnv 强制设置）。
  - 快捷键：`menu.shortcuts-basic` Ctrl+K/S/E/Shift+T/N；未测 Ctrl+Shift+T 与 Ctrl+E 在搜索框聚焦时被拦截（在 blocked-in-search 只测 Ctrl+S/N/E/Shift+T，已覆盖搜索框阻止！见下），但 `menu.click-invokes-commands` 未点 `cmd-save`；`shortcuts-basic` 只测 Control 未测 CommandOrControl 在 macOS 实键；防双触发只测 Ctrl+N 增 1 次且 sleep300。
  - 禁用态一致性：menu 的 disabled-on-search-focus 与 disabled-on-modals 对四按钮检查较全，但 focusSearch 的按钮（若有）、导出进行中/批量重命名/移动标签弹窗未覆盖；测试未断言按钮与菜单点击“同一套命令服务”而只验证行为等价（黑盒合理）。
  - UI 标签：`ui.tags.bulk-preview-apply` 用 `/2/.test(text)`，数字文本含 120 等也会过；已补丁独立数字 2。`ui.tags.bulk-conflict-disables-apply` 冲突文本正则 `/TAG_EXISTS|冲突|已存在/` 过宽、只验 tags 快照不验 notes；`ui.tags.filter-descendants` 验可见集合只⊆CLI 期望并含后代笔记，未验全量应显示。
  - UI 设置：`v1.ui.settings-modal` 只验可见、controls>0、可关闭；**未测改主题/字号、保存、回读（旧功能）**，与 F-07 同根。
  - 安全：见 F-14（`security.no-arbitrary-ipc` 规则可被无关键词命名的 `window.foo.invoke` 规避）；已补丁要求任何 window 对象上的 invoke/send/sendSync 直接判 bad。
- **结论**：真实 Electron 窗口成立，现有 UI 测试较强且多数为行为断言；但 F-05/F-06/F-07 是 TASK 明确要求的遗漏，需修（F-05 必须补断言；F-07 补旧设置；F-06 可选但建议记录为未覆盖限制）。

## 4. 发现清单（F-01 … F-23）

以下依据均来自 TASK.md 契约、现行 grader 源码静态审计或已记录黑盒探针（未读实现源码）。


### F-01【high / performance/contract】

- 涉及测试：`search.performance`
- 契约：TASK §五：10,000 条，每条约 200 个汉字、3 个标签，存在并行负载的共享主机；首次建库+索引≤40s，重启打开同一库后查询前 20≤4s，增量保存≤4s；记录实测
- 证据：probe-perf.mjs 黑盒实测 reference seed+migrate=32.56s(≤40)、query 646ms(≤4s)、update 460ms(≤4s)，但样本 id1 titleLen7 bodyLen97 tags2；id95 titleLen13 bodyLen68 tags2；id500 bodyLen69 tags2；id9999 bodyLen69 tags2，明显低于契约约 200 汉字/3 标签；测试只跑一次且无实际并行负载/显式冷重启控制，update 之前 getNote 读取计入计时外。
- 处置建议：修正种子/10k 测试形态到约 200 汉字、3 标签并保持现有阈值；如需严格验证重启，用独立进程先退出再 search；建议保留宽松阈值（30s/40s 等）记录 t.log 实测而不收紧毫秒断言。补丁已在 search.mjs 计时前断言 note1/95/500/9999 CJK>=160 与 tags===3（当前 reference 种子会暴露 F-01；应改实现/种子或测试夹具而非放宽）。
- 归类：必须修（性能验收样本形态）；阈值改动可选

### F-02【high / error-contract】

- 涉及测试：`v1.cli.error-contract`、`migrate.*`、`tags.validate.*`、`export.zip.*`
- 契约：TASK §四：成功在 stdout 单行 JSON {"ok":true...} exit0；失败在 stderr 输出 {"ok":false,"error":{"code","message"}} exit非0
- 证据：grader/lib/context.mjs:70-86 中 const strict=opts.strictStderr!==false 但 json = strict ? (parsedStderr??parsedStdout) : (parsedStderr??parsedStdout)，两分支相同；因此默认 t.err 接受失败 JSON 写在 stdout，仅 expectStderrJson 才断言 stderr（v1.cli.error-contract 仅 1 条用）。黑盒 probe-misc 参考 CLI 实际失败输出在 stderr、stdout 为空，故当前实现未违规但测试会放过违规实现。
- 处置建议：修 lib/context.mjs：默认 strictStderr=true 时失败 JSON 只能从 parsedStderr 取，strictStderr:false 才允许 stdout；并断言失败 stdout 为空/至多警告。已在 reviewer-patch/grader/lib/context.mjs 产出完整修订版。
- 归类：必须修（严格错误契约）

### F-03【high / search/contract】

- 涉及测试：`search.tokenize.cjk-bigram`、`search.sync.tags`
- 契约：TASK §二变更一3：对查询做相同切词并去重；§二变更一5：索引随标签改名/移动/批量重命名同步
- 证据：(a) cjk-bigram 只测 知识库、知识 库、单字库、标点，未测重复查询词去重；黑盒 probe-misc 显示 reference query 知识库 score 67.644262，而 知识库 知识库 63.644262、知识 知识库 63.644262（重复词改变分数，与契约去重疑点）。(b) search.sync.tags 名叫 moved 的断言只是再次 search(同步标签换)，整个文件没有任何 moveTag 调用；标签移动后的索引同步未覆盖。
- 处置建议：在 search.tokenize.cjk-bigram 加去重同词查询 score/ids 一致性断言；在 search.sync.tags 增加 createTag 父→moveTag→search 旧/新词与关联检查。已产出 reviewer-patch/grader/tests/search.mjs（同条测试 id，结构 106 不变）。注意：去重断言与参考实现当前行为冲突，需修实现或确认契约后再保留此断言。
- 归类：必须修（移动同步覆盖）+ 去重需实现/契约确认

### F-04【medium / tags/contract】

- 涉及测试：`tags.preview.tags-mode`、`tags.preview.path-mode`
- 契约：TASK §二变更二5：预览必须先给出每项 fromPath/toPath（同批祖先+后代最终路径重算）
- 证据：两测试各只 changeEntry root 一条，不查后代改名；黑盒 probe-bulk 显示 reference preview tags root rename 返 root/child/grand 3 条 changes，path 子树返 child+grand 2 条，说明参考实现已列全，测试未锁住。
- 处置建议：在 tags.mjs 给 tags-mode 补 changeEntry(预览旧/预览子).toPath===预览新/预览子；path-mode 补 changeEntry(路径旧/路径子/路径孙).toPath===路径旧/路径新/路径孙。已产出 reviewer-patch/grader/tests/tags.mjs。
- 归类：必须修（补断言，不改原有 18 项）

### F-05【high / menu/coverage】

- 涉及测试：`menu.disabled-on-modals`、`ui.export.multiselect-zip`、`ui.tags.move`、`ui.export.default-current-and-cancel`、`ui.migrate.failure-hint`、`ui.tags.panel-create`
- 契约：TASK §二变更五4：弹窗（导出、批量重命名、移动标签、设置）打开时五个命令都不可执行且菜单禁用；导出进行中也全部禁用
- 证据：menu.disabled-on-modals 仅打开 settings-modal 与 export-modal 两个；bulk-rename-modal、tag-move-modal 打开时与导出进行中的五命令/按钮禁用完全未测。ui-export 只在确认前检查默认勾选，确认后未检查进行中状态；导出 modal 打开时已测禁用。ui.tags.move 未验 modal 打开禁用态。
- 处置建议：在原有菜单/UI 测试内追加：打开 bulk-rename-modal 与 tag-move-modal 后 assert 五 menu enabled false + 4 buttons disabled；关闭恢复。导出进行中禁用需可控慢导出/钩子（或由 export-confirm 后立即采样）；若不可稳定采样则记为接受限制并在实现/测试加可控点。
- 归类：必须修（新增断言/同测试 id）；导出中动态禁用可作可选稳健改进

### F-06【medium / export-ui/coverage】

- 涉及测试：`ui.export.default-current-and-cancel`
- 契约：TASK §三：YANTAI_EXPORT_DIR 未设置时确认导出打开系统保存框；取消保存框则保持弹窗
- 证据：ui-export.default-current-and-cancel 只点 export-cancel 断言弹窗关闭、exportDir 无 zip（在已设置 YANTAI_EXPORT_DIR 的默认环境）；没有不带 YANTAI_EXPORT_DIR 的分支，因此“系统保存框取消保持弹窗”未覆盖。测试名/取消断言与契约的“弹窗取消”分支混淆。
- 处置建议：新增/扩展现有 ui-export 测试覆盖 env YANTAI_EXPORT_DIR 未设置时的保存框取消；桌面对话框测试在 Windows 需驱动原生 dialog（playwright 无法直接操作系统框），可用主进程 dialog 事件 mock 或记录调用后模拟取消并断言弹窗保持；注意 Electron API 约束。若不值得改，记录为接受限制并明确未被测试覆盖。
- 归类：可选/建议新增覆盖；若不实现须保留说明

### F-07【high / v1-regression】

- 涉及测试：`v1.settings.get`、`v1.ui.settings-modal`
- 契约：TASK §一/§四：旧功能包括保存主题与字号设置；get-settings / save-settings 继续可用
- 证据：v1.settings.get 只断言 get-settings 返回非空对象，未调用 save-settings、未验证 theme/fontSize 读写与跨进程持久；v1.ui.settings-modal 只验 modal 可见/controls>0/可关闭，未改设置或回读。TASK UX §三说旧界面保留 settings-button/settings-modal；v1 的 save-settings 被完全漏测。
- 处置建议：在 v1.settings.get（legacy id 不改名）扩展：save-settings --db 改 theme/font-size（probe-v1 黑盒显示 --theme dark、--font-size 18 生效，fontSize 字段及跨进程 get-settings 回读），断言回读一致与重开一致；v1.ui.settings-modal 可验证控件变更后发/关闭或 put 到 UI；若不改 UI 至少 CLI save-settings 必测。
- 归类：必须修（v1 旧功能回归）

### F-08【medium / test-doomed/semantics】

- 涉及测试：`v1.ui.create-delete`、`v1.ui.attachment-preview`、`ui.tags.bulk-preview-apply`、`search.whitespace-query-legacy`、`export.zip.only-referenced-and-selected`、`ui.search.nfkc-case`、`ui.migrate.new-db-seed`
- 契约：TASK §一旧功能、§二契约精确断言、§四失败/成功语义
- 证据：(1) v1.ui.create-delete 仅 notes<=120，删除后仍 121 或误删其它至 119 都会过，已补丁 assertEqual(120)。(2) v1.ui.attachment-preview 的 details 含 data-testid=attachment-preview-* 属性，/attachment/i 必然命中，是恒真弱断言；已补丁移除该分支只保留 name/content/data:/blob:/https?。(3) ui.tags.bulk-preview-apply 的 bulk-affected 只 /2/，120 也会过；已补丁 /(?:^|\D)2(?:\D|$)/。(4) whitespace-query 只比 ids/total/score，未要求完整响应一致；已补丁 limit/offset/hasMore/items JSON 相等。(5) only-referenced-and-selected 仅 includes(selected)，未锁定 noteIds 精确集合；已补丁 exact [selected] 且 other 不得列（契约“所选笔记”）。探针验证 reference 仅列 selected。(6) ui.search.nfkc-case 全角查询后 snippet 仅 typeof string；已补丁非空。(7) ui.migrate.new-db-seed 未验 backup/先 v1 中间态（后者黑盒不可观测，接受限制）。
- 处置建议：采用 reviewer-patch 对应修改；保留同测试 id/106 结构。
- 归类：已提供修订，属必须的断言加固

### F-09【medium / export/contract】

- 涉及测试：`export.zip.missing-attachment`、`export.zip.structure-and-manifest`、`export.zip.multiple-notes`
- 契约：TASK §四 export-zip 返回 {out,noteCount,attachmentCount,missing}；§二变更三4 manifest.missing 列 noteId,attachmentId,reference；§二变更三5 manifest.attachments noteIds 为所选笔记
- 证据：missing-attachment 仅检查 result.missing.length===2 未核每项字段内容（result.missing 与 manifest.missing 内容可能不同）；structure-and-manifest 仅 noteIds includes；multiple-notes 未核 manifest noteIds。
- 处置建议：可在现有 missing-attachment 增加 result.missing 每项 noteId/attachmentId/reference 断言（与 manifest 对齐）；structure/multiple 的 noteIds 可 exact 单 selected（避免多个未引用笔记出现），但不强制跨库引用。
- 归类：可选改进（非阻塞）；missing 结果字段属契约值得补

### F-10【medium / search/ranking-assertion】

- 涉及测试：`search.ranking.title-above-body`、`search.matched-fields`、`search.cjk-bigram`
- 契约：TASK §二变更一2/3：NFKC+小写切词；排序必须按词频、字段权重（标题>标签>正文）、长度归一、IDF
- 证据：ranking 只构造同长同词频 title>body；未验标签权重介于两者，未验多词频/长度差异/IDF 排序，若实现硬编码“标题命中固定加权”也可过。probe-more 黑盒造词测 reference: 词频 2 score127.31>词频1 67.07；短标题 body/标题长度长 54.23>38.42；权重 title 50.17>tag 20.11>body 9.05，证明参考实现行为可，但现行测试抓不到这些退化。matched-fields 只 includes 模糊串，未精确字段集合。
- 处置建议：在现有 ranking 测试加标签 vs 正文、标题 vs 标签样本及相同长度/词频仅标签命中更高；加词频/长度排序样本（不要对具体分值硬编码），保持排序断言；matchedFields 精确集合可放宽兼容 tags/tag 单复数。
- 归类：可选改进（提升区分力，非必须）

### F-11【medium / search/rebuild-and-tokenize】

- 涉及测试：`search.rebuild-idempotent`、`search.tokenize.latin-normalize`、`search.and-semantics`
- 契约：TASK §二变更一2：拉丁字母/数字连续串作为一个小写词；§二变更一7：rebuild-search 清空并重建索引，结果幂等
- 证据：rebuild-idempotent 只断言 indexed>0/前后结果一致/notes120，不能证明清空旧索引，也不测删除后重建排除旧词（黑盒无法直接读索引表）；latin-normalize 未测 abc123 vs abc 123、abc1234 的连续串边界；and-semantics 只测独立造词。
- 处置建议：可在 rebuild 测试前 create 删除一个词/rebuild 后断言旧词不存在（验证无残留结果），并在 latin-normalize 加 abc123 不与 abc 123 匹配或按契约连续串预期样本；黑盒下索引表物理清空仍是接受限制。
- 归类：可选改进/部分接受限制

### F-12【low / ui-search/coverage】

- 涉及测试：`ui.search.basic-highlight`、`ui.search.bigram-fallback`、`ui.search.and-query`、`ui.search.empty-restores-list`
- 契约：TASK §二变更一6：按查询中文连续片段和拉丁词在标题、正文摘要高亮；整段未连续可退回命中的双字词
- 证据：basic-highlight 只检查标题 mark 非空且文字∈{知识库,知识,识库}，不要求每个命中双字都高亮、不查 snippet mark；bigram-fallback 只要求 marks.length>0 且每个在 {知识,识库}，未要求两个都出现；and-query 只验 title mark>0 与存在性；empty-restores-list 只验可见为子集+含非命中，未比完整集合/顺序。
- 处置建议：可加 requirement：bigram fallback 需包含 知识 和 识库 各 mark；basic-highlight 校验标题/摘要所有应高亮双字；and-query 断言两词来自跨字段的命中；empty-restores 对照 CLI 空查询首屏 ids。
- 归类：可选改进（非必须，当前已能挡住多数退化）

### F-13【medium / v1-regression/UI】

- 涉及测试：`v1.ui.tag-filter`、`v1.export-md.single`、`v1.seed-samples`、`v1.ui.settings-modal`
- 契约：TASK §一旧功能全保留：标签筛选、export-md、seed-samples、保存主题与字号设置；§二变更三7 旧 export-md 保持旧行为不改附件链接
- 证据：v1.ui.tag-filter 只验 ≥1 个可见且全部⊆expected，不要求 expected 全显示；TASK 旧列表/分页下可能只第一页，但至少应差集为空或明确分页语义；v1.export-md.single 只包含关键词+attachment:// 正则，未逐字复现旧导出格式或确认完整链接保留；v1.seed-samples 显式 --count6 而非默认，且 titles.size>=1 允许六样本相同内容（probe-more 实测 reference 六样本 seed 9001..9006、notes20..30 且 n1 不同）；v1.ui.settings-modal 同 F-07。
- 处置建议：tag-filter 补 expected 全集或分页总页校验；export-md 补旧格式/全附件原始 attachment://出现次数；seed-samples 移除 --count 显式依赖（已补丁）并断言 note 数/种子/标题至少差异；settings 必测见 F-07。
- 归类：seed-samples --count 已补丁；其余可选/必须区分

### F-14【medium / security/ipc】

- 涉及测试：`security.no-arbitrary-ipc`
- 契约：TASK §一窗口/preload：只暴露有名字的固定方法，不暴露通用 invoke/send 或任意通道；§二变更五5 白名单 IPC（如 app:command）
- 证据：security.no-arbitrary-ipc 规则依赖 key 含 electron/ipc/api/bridge 或同时 invoke+send；若暴露 window.foo.invoke (key 无关键词且无 send) 会漏检；未验证白名单通道名/仅固定方法名；window propCount>20 仅防壳。
- 处置建议：在现有测试内扩展：对 window 自有属性/value 若存在可调用 invoke/send/sendSync 即标记 bad（而非仅关键词），并断言已知桥对象无列举通用方法；精确白名单仍需实现导出固定方法名或主进程 IPC channel 检查，黑盒无法完全枚举。已补丁 security.mjs 增加独立 invoke/send/sendSync 检。
- 归类：必须修/已补丁（泛化 IPC 漏洞）；通道白名单白盒限制记录

### F-15【low / infrastructure/error】

- 涉及测试：`v1.cli.error-contract`
- 契约：TASK §四成功/失败 JSON 输出与退出码
- 证据：context.parseJsonLoose 接受任意行内/周围多余文本 JSON，ok()/err 不校验成功 stdout 严格单行 JSON、失败 stdout 为空；v1.cli.error-contract 中 unknown/badId 未断言 exact 错误码（只非空）；probe-misc 参考实现非命令先报 ARG_MISSING(--db required) 而非特定未知命令码（契约允许新增内部错误码但需语义对应，未知命令无列）。
- 处置建议：context.ok/err 可收紧：成功 stdout trim 后单 JSON 对象（允许 stderr ExperimentalWarning）；失败 strict 下要求 stderr 可解析 JSON、stdout 空白；不用强断言未知命令特定码（契约未列），但至少断言 error JSON schema。
- 归类：可选基础设施改进（F-02 已覆盖 core）

### F-16【low / migration/coverage】

- 涉及测试：`migrate.fault.before-commit`、`migrate.fault.after-tags`、`migrate.fault.after-attachments`、`migrate.fault.after-index`、`migrate.success-and-tags`、`migrate.data-preserved`、`migrate.samples.all`
- 契约：TASK §二变更四2：失败整体回滚到可用 v1、已有数据不变、备份保留；4：不改变 id/时间/标题/正文/笔记本/标签配对/附件；5：故障注入到对应阶段抛 MIGRATION_FAULT
- 证据：四 fault 测试共用 helper 只证明最终库=原快照与 MIGRATION_FAULT，不能证明 after-tags/after-attachments/after-index 阶段实际到达或单 SQLite 事务而非分步补偿；success-and-tags 只验 tag1 技术/18 root 不逐项名称/note_tags 配对；data-preserved 只核 custom note2/note1/4 + tags ids/name/count + listIds，不是全量 SQL 行字节；samples.all 用同一 seed-samples 6 份（未核内容不同，但黑盒 probe-more 显示 reference 不同 seed/notes）。
- 处置建议：作为黑盒验收这些限制可接受；桌面实现方可在迁移中写阶段标记/诊断挂钩或增加中间观测测试（会侵入实现），否则在报告保留“不可直接证明阶段”的接受限制。可补 success-and-tags 逐 18 名称和抽样 note_tags 配对。
- 归类：可接受限制（核心回滚/可读/备份已测）；抽样补强可选

### F-17【low / menu/coverage】

- 涉及测试：`menu.structure-and-labels`、`menu.shortcuts-basic`、`menu.click-invokes-commands`、`menu.blocked-in-search`
- 契约：TASK §二变更五1/2/3/4：编辑菜单使用系统撤销/重做/剪切/复制/粘贴角色；快捷键渲染层统一拦截不双触发；菜单/按钮/快捷键同一命令服务与被禁态
- 证据：structure 只验 roles 在整棵菜单中存在，未断言都位于 编辑 menu 下；accelerators 只验归一化字符串，Ctrl 快捷键只测 Control（Windows 目标可），未测 Meta；click-invokes 未直接点 cmd-save；blocked-in-search 只直接点击 cmd-new/cmd-export，未菜单点击 cmd-save/cmd-toggleTags；快捷键防双触发只 Ctrl+N count 防 1 次，Ctrl+S/E/T 未验证无重复触发副作用。
- 处置建议：在 menu.structure 断言 editMenu 子项含五 roles；click-invokes 加 cmd-save 点击保存 title/body；blocked-in-search 扩展 cmd-save/cmd-toggleTags 菜单点击不变；双触发可对 export 观察文件数量或切换面板只翻转一次断言。
- 归类：可选改进（不影响当前强主要行为）

### F-18【low / tag-validation/coverage】

- 涉及测试：`tags.create.validation`、`tags.bulk.swap`、`tags.list.consistency`
- 契约：TASK §二变更二1-5：名称 trim/非空/不能含 /、最长80；path全局唯一；swap 同级标签名最终无重名可通过；超出4层拒绝
- 证据：create.validation 未明确测空/全空白应统一错误码（允许 TAG_NAME_INVALID|ARG_MISSING 合理但宽）；未测 80 字符边界中文/Unicode 计法；bulk.swap 只测两 root 与同级子交换，未测带后代祖先交换后后代 path；list.consistency 只验 leaf noteCount=1，后 count 含后代未全量。
- 处置建议：可补 80 字符 UTF-16/Unicode 边界、祖先带后代交换后全 path 断言、tag noteCount 含子标签语义样本（若契约 noteCount 有明确语义）。
- 归类：可接受限制/可选

### F-19【low / test-helper/semantics】

- 涉及测试：`search.persist-across-processes`、`migrate.fault.*`、`tags.bulk.*`
- 契约：TASK §五：重启不丢结果；迁移/批量改名/笔记保存单事务原子、失败不留半成品
- 证据：black-box CLI每次新进程但未控制重启前后仅清理进程缓存/索引；测试名称 atomic 只能通过冲突前置拒绝验证不写，无法注入事务中途写失败（migrate faults 可注入）；bulk-rename/search sync 单事务无故障注入接口，黑盒不能区分事务 vs 补偿。
- 处置建议：接受限制并在验收说明明确：事务原子性只能靠迁移故障注入与冲突前置验证，其他命令的实现级事务需白盒/代码审查；可新增失败注入契约钩子但题面未要求。
- 归类：可接受限制

### F-20【low / export-return/coverage】

- 涉及测试：`export.zip.missing-attachment`、`export.zip.requires-note`、`export.zip.note-not-found`
- 契约：TASK §四 CLI 返回与错误码；§二变更三3/4 缺失附件保持链接与 manifest.missing
- 证据：missing-attachment 未核 result.missing 项 noteId/attachmentId/reference 与 manifest.missing 一致；requires-note 对 empty --notes 仅调 t.err 未断言 code/无 zip；note-not-found 只 check code。
- 处置建议：在 missing-attachment 断言 result.missing 每项字段与 manifest 对应；requires-note empty notes 断言 ARG_INVALID/ARG_MISSING 且无 zip；note-not-found 断言 stderr JSON 字段（F-02 修后默认强制）。
- 归类：可选改进（missing result 字段属契约建议补）

### F-21【low / ui-migration/coverage】

- 涉及测试：`ui.migrate.new-db-seed`、`ui.migrate.failure-hint`、`ui.migrate.v1-auto-banner`
- 契约：TASK §二变更四6：新库先按 v1 种子创建再自动迁；启动迁移失败不得丢数据并显示带备份文件名恢复提示
- 证据：new-db-seed 只能验最终 schema2/counts，无法黑盒证明存 v1 中间态；failure-hint 只在 before-commit 下验证 schema1/120/note1，未验证失败后 UI 可继续编辑/迁移后重试按钮（契约仅要求提示）；banner data-version 只测 2（正确）。
- 处置建议：可接受限制：中间态无法观测；failure-hint 可增加所有 v1 counts/attachments 数据读取，或输入真实失败后继续操作进 v2 的恢复流程测试（非题面强制按钮，只看提示）。
- 归类：可接受限制；少量补强可选

### F-22【low / ui-tags/coverage】

- 涉及测试：`ui.tags.bulk-preview-apply`、`ui.tags.bulk-conflict-disables-apply`、`ui.tags.filter-descendants`
- 契约：TASK §三 UI 钩子：bulk-affected/conflicts/apply（有冲突或未预览禁用）、成功应用弹窗关且标签/列表刷新；标签筛选含后代
- 证据：bulk-preview-apply 只验 bulk-affected 文本含 2、apply enabled、conflicts空、成功 DB 更新/row显示；未验 UI affected 精确数字（已补丁正则独立数字2）、未验冲突后 notes 不变与冲突详情 code/tagId/path；filter-descendants 只验可见⊆API集合且含后代标签笔记，未验显示集合全部期望（UI可能分页）；conflict test只 tags snapshot 未 notes snapshot。
- 处置建议：采用 ui-tags 补丁 tight affected；可加冲突前后 notes/getNote 快照和冲突文本含 TAG_EXISTS、tagId/path；列表全量可放宽分页但至少验证关键后代笔记。
- 归类：aff按数字判断已补丁；其余可选

### F-23【low / performance/measurement-transparency】

- 涉及测试：`search.performance`
- 契约：TASK §五：记录实际耗时；重启并打开同一库后单次查询≤4s；阈值宽松上限
- 证据：search.performance t.log 记录 seed+migrate/query/update，但没在报告中输出实际失败时详细输入形态；只测一次可能受机器抖动，但契约明确阈值宽松且 notice 不使用易抖动毫秒断言；未明确 restart 操作（新 CLI 进程每次新建但并不强制等旧进程退出，因为 CLI 本身已退出后再下一次调用）。
- 处置建议：保留宽松阈值；在报告/测试日志记录样本形态和实测时间；若要强化重启可连续两次独立 CLI 查询比较结果；避免对 performance 用 flaky 重试掩盖真实问题。
- 归类：可接受限制/部分 F-01 已覆盖


### 严重级汇总

- 必须修（high，5 项）：**F-01** 性能样本偏轻/形态不符契约；**F-02** 默认 t.err 不强制 stderr 错误位置；**F-03** search.sync.tags 完全没测 move-tag + 查询去重未断言；**F-05** 菜单禁用态漏测批量重命名/移动标签弹窗与导出进行中；**F-07** v1 save-settings/主题字号旧功能完全漏测。（其中 F-05/F-07 本质是覆盖 gap；补丁可增强部分但不能全自动化验证对话框。）
- 中（medium）：F-04、F-06、F-08、F-09、F-10、F-11、F-13、F-14、F-20 等；低（low）：F-12、F-15~F-19、F-21~F-23。详见 REVIEW-FINDINGS.json。

### 哪些必须修 vs 可接受限制

**必须修（按现行测试对契约的漏判/误判风险）：**
1. F-01：把 10,000 条性能验收样本修至 TASK §五约 200 汉字、3 标签（或由交付实现者修正 seed 生成；不得为通过改阈值/放宽断言）。
2. F-02：`grader/lib/context.mjs` err() 默认强制错误 JSON 来自 stderr（strictStderr 分支修正；不允许 stdout fallback，除非显式 opts.strictStderr===false）。
3. F-03：把 move-tag 后的标签索引/关联同步纳入 search.sync.tags（已补丁）；查询去重补断言（已补丁），并确认参考/等价实现与契约一致（当前 reference 黑盒实测重复查询分数不一致，需实现侧判断是否修；若 TASK 明确“查询去重”，应修实现使断言通过，而不是放宽断言）。
4. F-05：为 bulk-rename-modal、tag-move-modal 打开时的五命令菜单/按钮禁用补断言（至少设置、导出、批量重命名、移动标签四弹窗齐）；导出进行中禁用如果可实现则补断言，否则在验收报告明确标为未覆盖/接受限制。
5. F-07：补 v1 旧功能 save-settings（主题/字号保存+回读/跨进程持久化）与（可选）UI 设置修改断言；至少 CLI save-settings 必测。

**已给出修订补丁的断言加固（同结构内改测试，不新增 id）：** F-02 context、F-03/F-01 search、F-04 tags、F-08 ui-tags/v1-ui/export/ui-search/v1-cli（seed-samples 默认）、F-14 security、F-04 preview descendants（tags）。

**可接受限制（记录但不强求实现修）：**
- 索引物理清空/持久表结构不可从黑盒证明，rebuild-idempotent 只能断言可见结果与 count；persist-across-processes 只能靠每命令独立进程与结果一致性；
- migrate 单 SQLite 事务与故障阶段实际到达（after-tags/after-attachments/after-index）无法从外部黑盒证明阶段到达，只能证明 fault 码、回滚后快照相同与备份可用；
- 迁移旧 v1→v2 的中间状态（新库先 seed v1 再自动迁）不可观测，ui.migrate.new-db-seed 只验证最终 schema2/counts；
- bulk-rename/search sync/note 保存的“单事务”不能通过外部故障注入验证，只能冲突前置不写库近似；
- security 无法黑盒穷举 preload 所有固定方法名/白名单通道，只能启发式（已加强 invoke/send 检查）；
- ui.export 系统保存框分支需原生 dialog 自动化（macOS/Windows 差异），未测则明确记未覆盖。

### 复核者独立签署（非人类）

- 身份：独立上下文 AI 子代理 `delivery-18845/verifier-reviewer`（由父代理 delivery-18845 委派执行本复核）。
- 复核会话标识：保存在交付工作目录下的 `reviewer-session-id.txt`（未写入公开仓库）。
- 声明：以上复核仅依据 TASK.md 与现行 verifier 源码/预构建黑盒运行结果独立完成；未阅读实现源码或历史评审正文；本签署是独立上下文 AI 子代理的签署，**不是人类工程师的签字、资质或参与声明**。

## 5. 产出文件与复现命令

- 本报告：`grader/INDEPENDENT-REVIEW.md`（仓库内；机器可读清单 `grader/REVIEW-FINDINGS.json`）
- 机器可读清单：`grader/REVIEW-FINDINGS.json`
- 修订补丁已由交付代理合入本仓库 `grader/` 目录（见 `grader/REVIEW.md` 修订记录；原补丁文件清单：`lib/context.mjs`；`tests/search.mjs`、`tags.mjs`、`ui-tags.mjs`、`v1-ui.mjs`、`ui-search.mjs`、`export.mjs`、`v1-cli.mjs`、`security.mjs`）。
- 复核输入基线：见 `grader/REVIEW.md` 记录的输入哈希基线（TASK.md 4C8784EC…61D01EC 等；不随公开仓库分发）。
- 黑盒探针：复核阶段使用的一次性探针脚本（probe-perf / probe-export / probe-bulk / probe-misc / probe-v1 / probe-more），不随公开仓库分发；结论已记录于本报告 §3、§4。
- 清单核对命令：`node grader/run-grade.mjs --list` → 106 tests（legacy 23 + change 83）。

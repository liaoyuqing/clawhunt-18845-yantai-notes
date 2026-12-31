# 砚台 · Electron 离线知识库需求变更题包

本仓库是面向 AI 模型训练与评测的原创题包：`workspace/` 给出可运行的 Electron 桌面端 v1，候选需在保留旧功能的前提下完成五项需求变更（倒排检索与高亮、标签层级与批量重命名、Markdown ZIP 导出、SQLite 迁移兼容、原生菜单与快捷键）。完整公开契约见 [`TASK.md`](TASK.md)。

产物四件套齐全：任务说明、初始 workspace、参考解（及等价解）、独立验收套件。验收套件由只读取公开 `TASK.md` 的独立上下文 AI 子代理设计（非人类工程师），隔离声明、覆盖矩阵与限制见 [`grader/REVIEW.md`](grader/REVIEW.md)。2026-12-31 返修轮（v2）另由另一名独立上下文 AI 子代理复核对 106 项 eval 逐项复核，报告见 [`grader/INDEPENDENT-REVIEW.md`](grader/INDEPENDENT-REVIEW.md)（机器可读 [`grader/REVIEW-FINDINGS.json`](grader/REVIEW-FINDINGS.json)）；复核者与实现作者/原 grader 作者不同上下文，未读实现源码，非人类工程师署名。

## 目录

| 路径 | 内容 |
| --- | --- |
| `TASK.md` | 题面、五项变更、CLI 与 UI 公开契约 |
| `workspace/` | 初始 v1 应用（Electron 主进程、preload、React 渲染层、TypeScript 核心、CLI） |
| `solution/overlay/` | 参考解：自建倒排表 + 显式事务索引同步 + FTS 之外的完整 v2 实现 |
| `equivalent/overlay/` | 等价解：SQLite FTS5 外部内容索引与触发器同步，共用外部契约 |
| `mutants/` | 11 份单点缺陷副本，每份有 `mutant.json` 与 `overlay/` |
| `grader/` | 独立黑盒 verifier、真实 Electron UI 测试、缺陷运行器、独立复核记录 |
| `rights/` | 来源与授权记录 `PROVENANCE.md` |
| `reports/` | `yt:pack`、`yt:replay`、`yt:rights` 等脚本输出 |
| `evidence/` | 最终树真实复跑日志、匿名访问记录与验证摘要 |

## 环境与依赖

- Windows + Node.js 22（本仓库实测 v22.22.2，npm 11.12.1），或等价 Linux/macOS 桌面环境。
- 需要可用的图形桌面会话（Electron 真窗口验收）；不依赖浏览器下载、固定端口或外网服务。
- `npm install` 需要一次网络访问以下载 Electron 45.8.2 运行时；之后构建、CLI 与 UI 验收可离线。
- 数据引擎为 Electron 45 / Node 22 内置 `node:sqlite`，无需原生重编；核心为 SQLite 文件，不启动任何服务。
- 依赖清单：React 18.3.1、Vite 5.4.11、TypeScript 5.7.2、fflate 0.8.2、Playwright Core 1.66.1（驱动 Electron）、Electron 45.8.2；许可见 [`rights/PROVENANCE.md`](rights/PROVENANCE.md)。

## 安装与运行

从仓库根安装依赖（npm workspaces 会安装根与 `workspace/` 依赖）：

```
npm install
npm run build
```

启动初始应用：

```
npm start --workspace yantai-notes
```

可选环境变量（`TASK.md` 公开契约的一部分）：`YANTAI_DB`（SQLite 文件）、`YANTAI_BACKUP_DIR`（迁移备份目录）、`YANTAI_EXPORT_DIR`（非交互导出目录）、`YANTAI_IMPORT_FILE`（非交互导入文件）。不设置时使用应用默认目录/系统对话框。

CLI 示例（在 `workspace/` 构建后）：

```
node workspace/dist/cli/yantai.js seed --db .tmp/demo.sqlite
node workspace/dist/cli/yantai.js list-notes --db .tmp/demo.sqlite --query 离线 --limit 3
node workspace/dist/cli/yantai.js export-md --db .tmp/demo.sqlite --note 1 --out .tmp/note-1.md
```

参考解由 `grader` 构建到临时副本，不修改 `workspace/`。手工运行参考解可复制 `workspace/`，再覆盖 `solution/overlay/` 后 `npm run build` 和 `npm start`。

## 验收命令与预期

在仓库根安装依赖并构建后，依次运行：

```
npm run yt:pack       # 四件套、至少 8 份缺陷副本、密钥/绝对路径扫描；生成 reports/yt-pack.json
npm run yt:replay     # 两个独立临时目录构建并启动真实 Electron；旧功能可用、v2 功能缺失、同种子一致
npm run yt:grade      # 初态：旧功能全过、变更用例全失败；参考解与等价解：全部通过
npm run yt:mutants    # 11 份缺陷副本逐份真实失败并命中预期；运行器异常/未命中使退出码非零
npm run yt:rights     # 核对来源、双许可与依赖记录；生成 reports/yt-rights.json
```

所有命令退出码 0 才通过。验收脚本自带临时目录（`.grader-tmp/`）、报告（`grader/reports/`）并在结束后清理；`yt:grade` 默认并发运行 CLI 用例，Electron UI 用例串行或受控启动。

独立 verifier 说明：

- 源文件位于 `grader/tests/`；节点可用 `node grader/run-grade.mjs --list` 查看全部测试 ID 与名称。
- 初态预期：`legacy` 用例全部通过，`change` 用例全部失败（`--expect initial` 默认）。参考解/等价解预期：全部通过（`--expect pass`）。
- 可用 `--variant initial|reference|equivalent`、`--only <id或前缀*>` 做局部复跑；测试适配层会按 `TASK.md` 契约复制 `workspace` 并覆盖相应 `overlay`。

## 缺陷副本

| id | 单点缺陷 | 预期失败测试（名称包含） |
| --- | --- | --- |
| `m01-stale-note-index` | 编辑标题/正文后不同步倒排索引 | `新建/改标题/改正文/删除在同一流程内同步索引` |
| `m02-stale-tag-assignment` | 改笔记标签后不同步索引 | `设置标签、批量改名/移动后标签索引与查询同步` |
| `m03-highlight-unescaped-html` | 高亮用未转义 innerHTML，注入 `<script>` | `高亮按纯文本转义` |
| `m04-export-absolute-links` | 导出附件链接写成 `/attachments/` 绝对路径 | `Markdown 链接同步使用相对路径` |
| `m05-export-drops-missing-link` | 缺失附件链接被静默删除 | `缺失附件不丢链` |
| `m06-bulk-conflict-accepted` | 批量重命名不把同层重名当冲突 | `批量重命名冲突` |
| `m07-migration-no-transaction` | 迁移不包在单事务中，失败无法完整回滚 | `故障注入 before-commit` |
| `m08-shortcut-search-guard-removed` | 搜索框聚焦时仍能误触后台命令 | `搜索框聚焦时快捷键与菜单点击都不能执行后台命令` |
| `m09-export-mutates-source` | 导出把改写后的正文写回源库 | `导出只读源库` |
| `m10-move-root-only` | 移动标签只更新自身，后代路径不变 | `move-tag 调整父级后自己与全部后代的 path/depth 一起更新` |
| `m11-tag-filter-no-descendants` | 标签筛选不含后代 | `按标签筛选笔记包含全部后代` |

每份副本只覆盖必要文件；`grader/run-mutants.mjs` 强制逐份运行同一套 106 条验收，校验每个 `expectedFailures` 均命中至少一个失败测试，并将构建错误、运行器异常与真实检出分开计数；任何未命中或异常都会使总退出码非零。

## 真实运行说明

- Electron 使用真实可执行文件（由 npm 安装的 Electron 45.8.2）通过 Playwright Core `_electron` 启动；测试断言窗口标题、真实 DOM、菜单、快捷键、IPC 与 SQLite 文件，不用浏览器假壳。
- UI 测试需要可用的图形桌面会话；CLI/数据库验收可在无显示环境通过 Node 22 运行。
- 迁移备份、导出和导入测试都使用临时目录；不在仓库留下数据库或导出文件。
- 失败证据与通过证据的原始日志见 `evidence/`；所有数字以最终复跑为准。

## 与原投标提案的差异

- Electron 31 + better-sqlite3 调整为 Electron 45.8.2 + Node 内置 `node:sqlite`：避免原生 ABI 重编，使 Node 22 与 Electron 主进程共用一套数据层；React 18 + TypeScript + Vite 的承诺不变。
- 参考解使用显式同事务更新倒排表（不使用数据库触发器）；等价解采用 FTS5 外部内容表 + 触发器。两者都通过同一套黑盒验收。
- 独立 verifier 由独立上下文 AI 子代理按公开题面设计并如实署名，不冒充人类工程师。

## 许可

代码 MIT（[`LICENSE-CODE`](LICENSE-CODE)）；题面、文档、合成数据与自绘素材 CC BY 4.0（[`LICENSE-CONTENT`](LICENSE-CONTENT)）；允许用于 AI 模型训练、评测、再分发及改写加工。来源与依赖许可见 [`rights/PROVENANCE.md`](rights/PROVENANCE.md)。
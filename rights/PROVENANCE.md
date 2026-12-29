# 来源与授权记录（Provenance）

生成日期：2026-12-29。作者：题包作者编写的原创材料；本文件只记录来源与许可，不记录任何会话标识或凭据。

## 1. 来源声明

- 「砚台」是虚构的离线知识库产品名称。应用场景、界面文案、种子笔记、标签、附件、测试样例与文档均为本任务原创合成，不是任何真实笔记软件、公司或用户的代码/数据。
- 初始工程 `workspace/` 由本题作者直接编写，没有复制真实项目、第三方模板、素材站图片、字体文件或数据库。`seed` 命令在运行时用固定随机种子 18845 合成 3 个笔记本、120 条 Markdown 笔记、18 个标签与 30 个附件；`seed-samples` 另合成 6 份小型旧库。任意重新运行产生可复现的同构数据。
- 所有 SVG 附件、文本附件、清单、测试笔记与 GUI 文案都由代码生成；没有真实用户姓名、邮箱、电话、地址、生产数据或有效凭证。
- 参考解 `solution/overlay/` 与等价解 `equivalent/overlay/` 为本题原创实现；等价解切换为 SQLite FTS5 外部内容索引，用于验证不同正确实现可以通过同一套黑盒验收。
- 独立验收套件位于 `grader/`，由一个只读取公开 `TASK.md` 的独立上下文 AI 子代理设计，非人类工程师签章；其隔离声明与覆盖矩阵见 `grader/REVIEW.md`。

## 2. 授权范围

- **代码**：`LICENSE-CODE`，MIT License。允许使用、复制、修改、合并、发布、分发、再许可及销售；允许 AI 模型训练、评测、再分发及改写加工，须保留版权与许可声明。
- **题面、文档、合成数据、自绘 SVG/界面与测试素材**：`LICENSE-CONTENT`，Creative Commons Attribution 4.0 International（CC BY 4.0）。允许复制、分发、改编、再混合及商业使用，也允许用于 AI 模型训练与评测；须署名、提供许可链接并注明是否修改。
- 原始许可文本随仓库 `LICENSE-CODE`、`LICENSE-CONTENT` 一并分发。第三方依赖保持各自许可证，不改变其许可。

## 3. 依赖清单与许可证

| 组件 | 用途 | 许可证（SPDX） | 来源 |
| --- | --- | --- | --- |
| Electron 45.8.2 | 桌面主进程与 Chromium 窗口 | MIT（内含 Chromium/Node 各自许可） | npm 官方包，Electron 项目 |
| react 18.3.1 / react-dom 18.3.1 | 渲染层组件 | MIT | npm 官方包，Meta |
| vite 5.4.11 / @vitejs/plugin-react 4.3.4 | 渲染层构建 | MIT | npm 官方包，Vite 团队 |
| typescript 5.7.2 | 类型检查与 Node 侧编译 | Apache-2.0 | npm 官方包，Microsoft |
| fflate 0.8.2 | 纯 JS ZIP 读写 | MIT | npm 官方包 |
| Playwright Core 1.66.1（playwright-core） | 驱动真实 Electron 窗口做验收 | Apache-2.0 | npm 官方包，Microsoft |
| @types/node / @types/react / @types/react-dom | 类型声明 | MIT | DefinitelyTyped |
| Node 内置 node:sqlite | Electron 主进程与 Node CLI 的 SQLite 引擎 | Node.js 许可证（MIT 风格，SQLite 为 Public Domain） | Node.js 22 / Electron 45 自带，无需原生重编 |

依赖通过公共 npm registry 安装并锁定在 `package-lock.json`；仓库不包含 `node_modules/` 或下载的二进制。安装阶段需要一次网络访问以下载 Electron 运行时，之后运行与验收不访问外网。

## 4. 修改与可追溯性

- 初始版本：v1，位于 `workspace/`；提交标识以仓库短提交为准，完整提交 SHA 见交付资产。
- 参考解 v2：`solution/overlay/`，按相对 `workspace/` 的路径覆盖；含补丁说明 `solution/README.md`。
- 等价解：`equivalent/overlay/`，共享命令/IPC/渲染层契约，但替换搜索索引实现为 FTS5 外部内容索引与触发器同步。
- 缺陷副本：`mutants/` 下 11 份单点缺陷，每份有可审计的 `mutant.json` 与覆盖文件。
- 真实运行日志与验收产物写入 `reports/` 与 `grader/reports/`；未伪造、未手写估计值。

## 5. 数据与隐私声明

本题包不包含真实生产数据、真实个人数据、有效凭证、密钥、Cookie、访问令牌或无权对外交付的第三方内容。`YANTAI_DB` 等环境变量指定的数据库是运行时生成的本地合成库，不随仓库分发。

## 6. 与原投标提案的差异披露

- 原提案提到 Electron 31 + better-sqlite3；实际使用 Electron 45.8.2 + Node 内置 `node:sqlite`，以避开 Electron/Node 原生 ABI 重编，使同一仓库在 Windows/Node 22 上可直接构建、运行和验证。React 18、TypeScript、Vite、离线/无账号/无遥测等承诺保持不变。
- 原提案提到参考解“自建倒排表、事务与触发器”；参考解实际用自建倒排表 + 显式同事务增量更新（无数据库触发器），等价解使用 FTS5 外部内容表 + 触发器。两者外部行为一致，均通过黑盒验收。
- 所有差异已在交付正文与 `REVIEW.md` 中如实列出，不声称未实测的结果。
# Session Hub · 会话搜索（Paseo 插件）

为 [Paseo](https://paseo.sh) 增加：**会话搜索与收藏备注**、**会话 Fork**、**快捷文案**（可一键插入输入框的提示词）、**文件浏览器**（项目目录树、文件内容搜索、打开文件预览），以及**Git 状态**（分支与工作区变更、分支/提交/未提交 diff、完整文件查看）。

> English overview for the plugin registry: [OVERVIEW.md](OVERVIEW.md) · 中文：本文件

![会话搜索与筛选界面](assets/screenshot-search.png)

## 功能特性

- **会话搜索**：搜索会话标题、备注与用户/助手消息正文；空搜索时按「最后一次 AI 回复时间」倒序展示全部会话（附最后回复预览）。
- **筛选**：时间（1/3/7/30 天、全部，**默认最近 3 天**）、项目（单/多选）、目录（按会话实际 cwd，单/多选）、仅看收藏；偏离默认时出现「重置筛选」。点击时间选项会弹出简短提示（例如「时间范围：最近 30 天」）作为即时反馈。
- **收藏与备注**：输入框上方「收藏」胶囊或结果卡片一键收藏；可写备注；备注参与搜索并高亮。
- **会话 Fork**：输入框上方「Fork」胶囊（收藏与快捷文案之间）或卡片「Fork」按钮，基于当前会话上下文在同一工作区创建新会话并尝试自动打开；沿用原 provider/模型/thinking，不继承原权限模式。
- **快捷文案**：侧边栏顶部独立入口「快捷文案」维护一组常用提示词；输入框上方「快捷文案」胶囊可快速选择并插入当前输入框（不会自动发送）；支持新增、编辑、删除。
- **文件浏览器**：侧边栏顶部独立入口「文件浏览器」；选择项目后以多层目录树浏览（类似 VS Code 的展开/折叠），点击文件预览内容；支持**内容搜索**，可按**项目（多选）**与**文件后缀（多选）**过滤，点击匹配结果打开文件。
- **Git 状态**：侧边栏顶部独立入口「Git 状态」；按项目查看当前分支、暂存/未暂存/未跟踪变更与最近提交；可选择基线分支查看分支 diff；点击文件或分组查看未提交/分支/提交 diff；diff 面板可点「查看完整文件」查看带行号与 GitHub 主题的完整文件内容（只读）。
- **本机运行、无外网请求**：索引、收藏、文案都在 daemon 主机本地保存，不访问外部网络服务、无遥测。

## 环境要求

- Paseo daemon 与客户端（网页/桌面）版本 **≥ 0.22.4**（清单声明 `requirements.paseo: ">=0.22.4"`，daemon 与客户端都会校验）。
- daemon 已开启插件开关（`pluginsEnabled: true`）。
- 无运行时 npm 依赖、无需构建步骤：只使用宿主提供的模块（`@getpaseo/plugin`、React、React Native、`@tanstack/react-query`、`zod`），TypeScript 由 Paseo 直接编译。

## 安装

### 1. 从 Paseo 插件市场安装（审核通过后）

```bash
paseo plugin add mafulong/session-hub
```

（`owner/slug` 以 [paseo.sh/plugins](https://paseo.sh/plugins) 的上架记录为准。）

### 2. 直接从 GitHub 安装

```bash
paseo plugin add git:mafulong/paseo-session-hub
paseo plugin add git:mafulong/paseo-session-hub --ref <commit>
```

Git 来源的更新是手动的：需要新版本时提交新 commit 并重新安装/更新引用。

### 3. 本地目录安装（开发）

```bash
git clone https://github.com/mafulong/paseo-session-hub.git
paseo plugin install /绝对路径/paseo-session-hub
```

### 4. 首次启用与授权

1. 在 daemon home 的 `config.json`（默认 `~/.paseo/config.json`）里设置 `"pluginsEnabled": true`，然后执行 `paseo reload --json`；也可以在客户端「设置 → 插件」里开启。
2. 打开 Paseo 客户端，首次会弹出「允许在此应用中运行此插件？」，点「允许」。
3. 确认运行：`paseo plugin ls` 显示 `session-hub running`。

> 注意：插件是受信任、无沙箱的代码。daemon 端插件可以访问 daemon 主机的文件、进程与网络；客户端插件代码运行在 Paseo 应用内。请只安装信任的插件。本插件的文件浏览器对项目目录只做只读访问（列目录、读文件、内容搜索），不写入任何文件。

## 使用指南

### 入口一览

| 入口 | 位置 | 作用 |
| --- | --- | --- |
| 侧边栏顶部「会话搜索」 | 左侧边栏最上方第 1 行（书签图标） | 打开会话搜索页面 |
| 侧边栏顶部「文件浏览器」 | 左侧边栏最上方第 2 行（文件夹图标） | 打开文件浏览器页面 |
| 侧边栏顶部「Git 状态」 | 左侧边栏最上方第 3 行（分支图标） | 打开 Git 状态页面 |
| 侧边栏顶部「快捷文案」 | 左侧边栏最上方第 4 行（文档图标） | 打开快捷文案管理页面 |
| 「收藏 / 已收藏」胶囊 | 每个已打开会话输入框上方 | 一键收藏；已收藏时点击打开备注弹层 |
| 「Fork」胶囊 | 会话输入框上方（收藏与快捷文案之间） | 基于当前会话上下文创建新会话 |
| 「快捷文案」胶囊 | 会话输入框上方 | 打开快捷文案列表并插入输入框 |
| 命令面板 ⌘K / Ctrl+K | 搜索「会话搜索」「文件浏览器」「Git 状态」「快捷文案」 | 打开对应页面 |
| 快捷键 `Mod+Alt+F`（⌥⌘F） | 全局 | 打开会话搜索页面（可在 设置 → 快捷键 修改） |

> 新建工作区的草稿页没有已有会话，不显示「收藏 / Fork / 快捷文案」胶囊；四个页面仍可从侧边栏顶部和命令面板打开。

### 会话搜索

- **关键词**：输入即搜（约 220ms 防抖）。空格分隔的多个词需全部命中（AND）；不区分大小写；中文按子串匹配，无需分词。注意是子串匹配（搜 `hi` 也会命中 `thinking` 中的 `hi`）。
- **搜索范围**：标题、备注、用户消息与助手消息正文。标题命中权重最高，其次备注，最后消息正文；同分按会话更新时间倒序。
  - 没有标题的会话用「首条用户消息前 72 字」作为兜底标题；再没有显示「未命名会话」。
- **空搜索列表**：搜索框为空时按「最后一次 AI 回复时间」倒序列出会话；每张卡片显示已归档/已收藏标记、消息条数、标题、`项目 · provider · 最后回复时间`、备注（如有）、最后一条 AI 回复预览（前 220 字，空白折叠）。
  - 排序时间 = 最新助手消息时间；无助手回复时回退到会话最新消息 / `lastUserMessageAt` / `updatedAt`（此时无预览）。
- **时间筛选**：1 天 / 3 天 / 7 天 / 30 天 / 全部，**默认最近 3 天**。判定依据是会话最新一条消息时间（回退顺序：最新消息 → `lastUserMessageAt` → `updatedAt`），不是 agent 元数据更新时间。时间过滤作用在**会话级**：入选会话展示全部匹配消息（含更早的）；仅标题/备注命中但会话不在时间窗口内的不会出现。点击时间 chip 会显示「时间范围：最近 X 天」toast 提示。
- **项目筛选**：列出有已索引会话的 Paseo 项目（`projectKey` / `projectName`，缺失时回退 cwd 目录名）；多选任一命中，默认「全部项目」；重名项目 chip 附带完整路径。
- **目录筛选**：列出有已索引会话的 cwd（家目录显示为 `~`）；多选任一命中，默认「全部目录」。
- **仅看收藏**：只看已收藏会话（与关键词、时间、项目、目录同时生效）。空搜索 + 仅看收藏 = 收藏列表；取消后显示全部会话。
- **组合与重置**：时间、项目、目录、仅看收藏、关键词全部可叠加（不同筛选间 AND；项目/目录多选组内 OR；关键词各词 AND）。任一筛选偏离默认值时顶部出现「重置筛选」，恢复「最近 3 天 + 全部项目/目录 + 取消仅看收藏」。
- **结果**：顶部显示「找到 N 个会话 · 最近 3 天 · 全部项目 · 耗时 X ms」（空搜索显示「共 N 个会话 · 按最后 AI 回复倒序 · …」）。搜索最多返回 60 个会话，每个会话最多 3 条匹配片段并高亮关键词；点击卡片或「打开会话」跳转到会话。
- **索引状态**：顶部显示「已索引 x/y 个会话 · N 条消息」，索引中显示剩余进度；点「刷新索引」立即触发同步。顶部还有「快捷文案」按钮可跳到文案管理。

### 收藏与备注

- 会话输入框上方点「收藏」胶囊：立即收藏并提示；变为「已收藏」后再点：弹出小面板，可编辑备注、保存、取消收藏，或「打开会话搜索」。
- 会话卡片 / 搜索结果卡片上的「收藏 / 取消收藏」按钮同样可操作；已收藏的卡片显示「编辑备注」。
- 备注为自由文本（上限 5000 字符，保存时去首尾空白），参与搜索并高亮。
- 已删除会话的收藏仍保留（标题用收藏时快照），可手动取消收藏。

### 会话 Fork

- **触发**：会话输入框上方「Fork」胶囊，或会话列表 / 搜索结果卡片上「收藏」后面的「Fork」按钮。
- **行为**：
  1. 用插件索引中该会话的标题、cwd 与用户/助手消息正文构造 `chat_history` 文本附件：`<chat-history-summary>\nChat history from a previous Paseo session.\nSource session: <标题>\nSource directory: <cwd>\n\nUser: ...\nAssistant: ...\n</chat-history-summary>`。上限 60,000 字符：超长时从最新消息往前保留、开头加 `[Earlier messages omitted]`；第一条就超长时中间截断并标记 `[Message truncated]`。
  2. 读取原会话快照，沿用 provider、模型（`provider/model`）与 thinking 选项；**不继承**权限/审批模式（例如 bypass），新会话使用默认权限设置。
  3. 在原工作区调用 `workspaces.ref(workspaceId).agents.create` 创建新会话，标题 `Fork · <原标题>`（最长 80 字符），首条消息附带上述附件和一条简短等待提示词（`FORK_WAIT_PROMPT`）。原工作区不可用时回退用原 cwd 创建新工作区。
  4. 成功后提示「已创建 Fork 会话：<标题>」并尝试自动打开（胶囊走 `paseo://h/<host>/agent/<新会话ID>` 深链，卡片走页面导航）；失败可在侧边栏手动打开。
- **注意**：Fork 会在目标模型上实际发起一轮对话（等待确认提示词），消耗一次模型调用；上下文只来自对话正文索引（不含 reasoning、工具调用输出、子代理）；原会话未完成索引或已删除时 Fork 报错。

### 快捷文案

- 侧边栏顶部「快捷文案」行直接打开管理页面（也可从会话输入框上方「快捷文案」胶囊弹层底部的「管理 / 新建文案」、会话搜索页顶部「快捷文案」按钮、命令面板「打开快捷文案」进入）。
- 在任意已打开会话点「快捷文案」胶囊：弹出列表（标题 + 两行内容预览）；点选后把文案插入当前输入框的光标位置（替换选中文本）、聚焦输入框、关闭弹层并提示「已插入文案：<标题>」。**只改输入框草稿，不会自动发送。**
- 管理页支持新建（标题 ≤ 80 字，内容 ≤ 5000 字，均不能为空）、编辑、删除；按添加顺序排列。
- 首次运行预置一条示例：标题 `代码 Review`，内容 `代码review, 不要过度设计和改动，确保逻辑正确。`；全部删除后保持为空，不会重新预置。

### 文件浏览器

- **项目来源**：Paseo 已注册的项目（通过 Paseo SDK 的 `projects.list` 读取 `projectId`、名称、根路径 `projectRootPath`、类型；不存在的目录会被过滤）。项目按名称排序；默认优先选择第一个 git 项目作为目录树项目。
- **目录树**：
  - 左侧「项目」按钮点击切换目录树（一次浏览一个项目的目录树），并有「显示隐藏项」开关：默认隐藏以 `.` 开头的文件和目录，打开后显示（`.git`、`.DS_Store` 始终跳过）；顶部「项目」chips 用于内容搜索的多选项目过滤。
  - 目录行点击展开/折叠，子目录按层级缩进懒加载（只有展开的目录才会请求子项），使用虚拟化列表渲染，类似 VS Code 的多层目录体验；文件行点击在右侧预览。
  - 跳过符号链接、`.git`、`.DS_Store`；目录列表最多 800 项（超出时在树中提示）；排序为目录在前、文件在后，名称不区分大小写；折叠目录会释放已缓存的子项。
- **打开文件**：右侧预览显示文件名、大小、`项目 / 相对路径` 与内容；代码区采用 GitHub 风格配色（浅色/深色主题自适应），带行号栏并虚拟化渲染（最多显示前 10000 行）。最多读取 64 KB，超出时提示「文件较大，仅显示前 64 KB」；二进制文件（前 8000 字节含 NUL）提示无法预览；可点「关闭」。
- **内容搜索**：顶部输入关键词（约 300ms 防抖）后显示搜索结果（不区分大小写的**字面子串**匹配，空格也按字面匹配）。
  - 过滤：**项目过滤**（多选，默认「全部项目」）、**后缀过滤**（多选，默认「全部后缀」；后缀列表由所选项目中扫描到的扩展名按文件数降序给出，最多显示前 40 个）。
  - 结果：每个文件显示项目名、相对路径、大小、匹配行数与最多 3 条匹配行（显示行号与高亮片段，长行截取 240 字符窗口）；点击任意匹配行或文件卡片打开该文件，并提供「返回搜索结果」。
  - 安全与跳过规则：跳过目录 `.git`、`node_modules`、`.next`、`.nuxt`、`dist`、`build`、`out`、`target`、`vendor`、`.venv`、`venv`、`__pycache__`、`.cache`、`coverage`、`.turbo`、`.parcel-cache`、`.pytest_cache`、`.mypy_cache`、`.tox`、`.eggs`、`Library`、`.Trash`、`.Spotlight-V100`、`.fseventsd`；跳过二进制文件（含 NUL 字节）与大于 1 MB 的文件；不跟随符号链接；所有路径都限制在项目根目录内（realpath 校验，拒绝 `..` 与越界符号链接）。
  - 限制：单次搜索最多返回 80 个文件、扫描 5000 个文件与 8000 个目录、4 路并发、时间预算 4 秒；达到任一上限时结果头部会标注「结果已截断」。
- 文件浏览器所有操作都是**只读**的，不会修改或删除文件。
- 所有按钮/胶囊/筛选控件在按下时立即触发并给出反馈（选中态变化、toast 或界面跳转），并做了重复触发保护。

### Git 状态

- **入口与项目**：侧边栏顶部第 3 行「Git 状态」（文件浏览器下方、快捷文案上方），也可从命令面板「打开 Git 状态」进入。顶部列出 Paseo 已注册项目中包含 `.git` 的仓库（或 kind 为 git），默认选中第一个，可点击切换；右侧「刷新」按钮重新读取状态。
- **分支与变更**：显示当前分支（含分离 HEAD 标记）、上游分支、ahead/behind、尚无提交提示；变更按 VS Code 风格分为「暂存更改」「更改」「未跟踪」，以及「最近提交」列表（默认最近 30 条，显示短 hash、提交信息、作者与相对时间）。
- **分支对比**：左侧「选择基线」可在已列出的本地/远程分支中选择基线（最多 100 个；默认优先 upstream，其次 main/master/origin/main/origin/master/develop 等），显示当前分支与基线之间的变更文件列表「分支更改 · <基线>」；点击文件查看该文件的分支 diff，点击分组标题查看全部分支 diff。分支 diff 直接比较两个分支树（无共同祖先也可用），同样带 GitHub 配色、双列行号与 200 KB / 5000 行限制。
- **查看 diff**：
  - 点击单个变更文件查看未提交 diff：暂存文件用 `git diff --cached`，工作区文件用 `git diff`，未跟踪文件用 `git diff --no-index`（大于 1 MB 的未跟踪文件跳过并提示）；未跟踪目录会提示在文件浏览器中查看。diff 区域采用 GitHub 风格配色（浅色/深色自适应）：旧/新双列行号、新增行绿色背景与绿色行号、删除行红色背景与红色行号、hunk 蓝色高亮；行内容虚拟化渲染（最多 5000 行）。
  - 点击「暂存更改」/「更改」分组标题可查看该组全部未提交 diff。
  - 点击最近提交查看提交信息、正文与变更文件列表；点击文件查看该文件在该提交中的 diff，点击「查看完整 diff」查看整次提交 patch。
- **查看完整文件**：单文件 diff 面板点击「查看完整文件」可查看完整内容：未提交/未跟踪文件读取工作区内容，提交 diff 读取该提交版本，分支 diff 读取当前 HEAD 版本；带行号、GitHub 主题（浅色/深色自适应）与虚拟化渲染（最多 10000 行）；最多 64 KB，二进制文件仅提示大小，版本文件超过 1 MB 时提示暂不查看；可点「返回」回到原 diff 或「关闭」。
- **性能与内存**：git 命令直接通过 `execFile("git", args)` 调用（不经过 shell），8 秒超时、2 MB 输出上限、`GIT_OPTIONAL_LOCKS=0`（不写 index 锁）；状态每类最多 300 条、最近提交最多 30 条（上限 50）、单次提交与分支更改文件最多 500 个；单个 diff 截断到 200 KB，前端按行虚拟化渲染且最多 5000 行；完整文件最多 64 KB / 10000 行，版本 blob 超过 1 MB 拒绝读取；diff/文件查询缓存保留 15–30 秒且失败不重试；commit hash 仅接受 4–64 位十六进制，分支名与文件路径均做校验并限制在项目目录内。
- **只读**：仅执行 `status/log/show/diff/diff-tree` 等读取命令，不会提交、暂存、检出或修改任何文件。

## 数据与存储

索引与用户数据位于 daemon 主机的插件数据目录：

```
~/.paseo/plugin-data/session-hub/        # 或 $PASEO_HOME/plugin-data/session-hub/
├── agents/                              # 按会话分片的索引缓存（每会话一个 gzip JSON）
│   └── <encodeURIComponent(agentId)>.json.gz
├── favorites.json   # 收藏与备注（用户数据）
└── templates.json   # 快捷文案（用户数据）
```

- `agents/<id>.json.gz`：`{ "version": 2, "savedAt": "...", "agent": { ... } }`，`agent` 保存标题、cwd、projectKey/projectName、provider、状态、归档时间、更新时间、同步游标（epoch/maxSeq/olderCursor 等）与消息数组（`seq`、`role`、`text`、`ts`）。
- **只写变化的会话**：同步或元数据变化只把对应会话标记为脏，写盘仅重写这些会话的分片；未变化分片不被触碰；会话被删除时对应分片一并删除。异步 gzip（level 4）+ 临时文件 rename，600ms 防抖。
- **旧版迁移**：存在旧单文件 `index.json` 且 `agents/` 无分片时，启动时读取并把所有会话写入分片，完成后删除旧文件。
- `favorites.json` / `templates.json`：结构与前述一致，原子写入。
- 某个分片、旧 `index.json`、`favorites.json` 或 `templates.json` 解析失败（非「文件不存在」）时，会先重命名为 `*.corrupt-<时间戳>` 保留现场，再按空数据/空会话启动（`templates.json` 重新预置默认文案）。
- 文件浏览器不保存任何文件内容或索引，只做实时只读访问。

### 索引包含 / 不包含

- **已索引**：会话标题、cwd / 项目 / provider 元数据、归档状态、更新时间、用户与助手消息正文（单条上限 50,000 字符）。
- **不索引**：reasoning / 思考内容、工具调用（名称、参数、输出）、错误通知等非对话项、子代理会话、非文本附件内容（图片只索引文字，不解析内容）。
- **范围**：包含归档会话与后台 agent（归档会话显示「已归档」）；只索引 Paseo 自己的 agent 列表；未进入 Paseo 的外部 agent 会话不会出现。

### 索引何时更新（同步机制）

由打开着的 Paseo 客户端驱动（0.22.4 插件服务端无常驻 Paseo 客户端）：

1. 打开已启用并允许插件的客户端（或插件页面）时立即调用 `hub.sync`。
2. 首次全量回填：每次调用约 1.2 秒预算（每页 300 条、每次最多 6 页），未完成时客户端约每 60ms 续一次，完成后退避为每 5 秒心跳。
3. 增量更新：心跳对比 agent 列表与元数据，更新过的会话只拉 `seq > 已索引最大 seq` 的新消息。
4. 钩子加速：`agent.turn.after` / `agent.create.after` / `agent.archive.after` 标记脏会话。
5. 重置与回滚：timeline `epoch` 变化或 `reset` / `gap` / `staleCursor` / `retirements` / 序号窗口缩小 → 该会话整体重建。
6. 失败退避 15 秒；daemon 重启/插件重载后直接从分片加载，只补变化会话；无客户端打开时暂停，下次连接后补上。

## 性能

- 会话索引常驻内存，消息预计算小写文本；时间/项目/目录过滤在关键词匹配前剪枝；每会话只生成前 3 条片段。基准：20,000 条消息 / 约 217 万字符单次搜索约 3–5 ms。
- 存储压测（1 个 20,000 条大会话 + 5 个 200 条小会话，共 21,005 条消息）：首次全量同步 127 ms、首次写 6 个分片 37 ms（压缩后约 307 KB）、追加 5 条消息增量同步 8 ms + 仅重写大会话分片 33 ms、重载 53 ms、搜索 6 ms。
- 文件内容搜索使用 4 路并发异步读取并有文件数/目录数/时间/结果数上限；实测 tools 项目（15 个匹配文件）约 6–7 ms，全项目扫描在上限处约 150 ms 截断返回。
- Git 状态按需执行 git 子进程（8 秒超时 / 2 MB 输出上限），状态与提交列表上限 300 条/30 条，单个 diff 截断 200 KB 且前端虚拟化渲染（≤5000 行）；不缓存大块 diff（15 秒后释放）。

## 插件接口（RPC）

| RPC | 输入 | 输出 |
| --- | --- | --- |
| `hub.search` | `{ query, favoritesOnly?, limit?, days?, projects?, directories? }`（`days` 省略默认 3，`null` 不限时间） | `{ terms, totalSessions, tookMs, sessions }` |
| `hub.sessions` | `{ favoritesOnly?, days?, projects?, directories?, limit? }`，按最后 AI 回复倒序 | `{ totalSessions, tookMs, sessions }`（含 `lastReplyAt` / `lastReplyPreview`） |
| `hub.facets` | `{}` | `{ directories: [{ key, label, cwd, sessionCount, lastActiveAt }] }` |
| `hub.projects` | `{}` | `{ projects: [{ key, name, cwd, sessionCount, lastActiveAt }] }` |
| `hub.sync` | `{ budgetMs? }` | `{ pending, totalAgents, indexedAgents, totalMessages, changed }` |
| `hub.status` | `{}` | `{ totalAgents, indexedAgents, totalMessages, pending, syncing, lastSyncAt }` |
| `hub.favorites.list` / `.set` / `.remove` | `{}` / `{ agentId, note }` / `{ agentId }` | 收藏视图 / `{ favorite }` / `{ removed }` |
| `hub.templates.list` / `.save` / `.remove` | `{}` / `{ id?, title, text }` / `{ id }` | 文案列表 / `{ template }` / `{ removed }` |
| `hub.fork` | `{ agentId }` | `{ agentId, title, workspaceId }`（工作区不可用时回退新建工作区，`workspaceId` 为 null） |
| `files.projects` | `{}` | `{ projects: [{ key, name, root, kind }] }`（仅保留存在目录） |
| `files.tree` | `{ projectKey, path?, showHidden? }` | `{ projectKey, path, entries: [{ name, path, type, ext }], truncated }` |
| `files.read` | `{ projectKey, path }` | `{ projectKey, path, name, ext, size, truncated, binary, content }` |
| `files.search` | `{ query, projectKeys?, extensions?, limit? }` | `{ query, totalFiles, truncated, tookMs, files: [{ projectKey, projectName, path, name, ext, size, matchCount, matches }] }` |
| `files.extensions` | `{ projectKeys? }` | `{ extensions: [{ ext, count }], truncated }` |
| `git.projects` | `{} ` | `{ projects: [{ key, name, root }] }`（仅包含 Git 项目） |
| `git.status` | `{ projectKey }` | `{ projectKey, branch, detached, upstream, ahead, behind, noCommits, staged, unstaged, untracked, truncated }` |
| `git.diff` | `{ projectKey, path?, staged?, untracked? }` | `{ projectKey, diff, truncated }` |
| `git.commits` | `{ projectKey, limit? }` | `{ projectKey, commits: [{ hash, shortHash, subject, author, authoredAt, parents }] }` |
| `git.commit` | `{ projectKey, hash }` | `{ projectKey, commit: { hash, shortHash, subject, body, author, authoredAt, parents, files, filesTruncated } }` |
| `git.commit.diff` | `{ projectKey, hash, path? }` | `{ projectKey, hash, path, diff, truncated }` |
| `git.branches` | `{ projectKey }` | `{ projectKey, current, detached, branches } ` |
| `git.branch.changes` | `{ projectKey, base }` | `{ projectKey, base, mergeBase, files, filesTruncated }` |
| `git.branch.diff` | `{ projectKey, base, path? }` | `{ projectKey, base, mergeBase, path, diff, truncated }` |
| `git.file` | `{ projectKey, path, ref? }` | `{ projectKey, path, ref, name, size, truncated, binary, content }` |

服务端钩子：`agent.turn.after` / `agent.create.after` / `agent.archive.after`。

## 项目结构

```
paseo-plugin/ (repo: paseo-session-hub)
├── paseo-plugin.json / package.json / tsconfig.json
├── OVERVIEW.md / OVERVIEW.zh-CN.md
├── assets/screenshot-search.png
├── index.client.tsx           # 客户端入口：页面、侧边栏四项、胶囊、动作、命令面板
├── index.server.ts            # 服务端入口：RPC 与钩子注册
├── shared/contracts.ts        # 共享 Zod RPC 契约与类型
├── server/
│   ├── core.ts                # 时间线游标状态机、片段/高亮、搜索与过滤排序、Fork 上下文构造
│   ├── fork.ts                # 会话 Fork：chat_history 附件 + 新建会话
│   ├── files.ts               # 文件浏览器后端：项目列表、目录树、文件读取、内容搜索、后缀汇总
│   ├── git.ts                 # Git 状态后端：分支/变更/提交/diff（只读、限流与截断）
│   └── hub.ts                 # 分片存储、增量同步、筛选、收藏与文案
├── client/
│   ├── hub-screen.tsx         # 会话搜索页面
│   ├── favorite-pill.tsx      # 「收藏」胶囊与备注弹层
│   ├── fork-pill.tsx          # 「Fork」胶囊
│   ├── template-pill.tsx      # 「快捷文案」胶囊与插入弹层
│   ├── templates-screen.tsx   # 快捷文案管理页面
│   ├── file-browser-screen.tsx# 文件浏览器页面
│   ├── git-screen.tsx         # Git 状态页面（变更、分支对比、提交、diff、完整文件查看）
│   ├── code-view.tsx          # GitHub 主题行号代码查看组件（文件预览与 Git 完整文件共用）
│   ├── github-theme.ts        # GitHub 浅色/深色代码配色（带缓存）
│   ├── favorites.ts / templates.ts / format.ts / press.ts
└── test/
    ├── core.test.ts           # 核心逻辑单测 + 搜索性能基准
    ├── hub.test.ts            # 同步/搜索/筛选/分片存储/迁移/收藏/文案
    ├── fork.test.ts           # Fork 参数/回退/错误路径
    ├── files.test.ts          # 文件树/读取/内容搜索/过滤/越界与符号链接安全
    └── git.test.ts            # Git 状态/未提交与未跟踪 diff/提交 diff/路径与 hash 校验
```

## 开发与调试

```bash
npm install            # 仅开发/类型依赖
npm run typecheck      # tsc --noEmit
npm test               # 编译并运行 core / hub / fork / files / git 测试
paseo plugin reload session-hub
paseo plugin logs session-hub
paseo plugin ls
```

- 客户端代码只可导入 `@getpaseo/plugin` 及 `/client`、`/client/ui`、`react`、`react-native`、`@tanstack/react-query`、`zod`；不可导入 Node 模块或 `server/`。服务端不可导入 `client/` 或 React。`shared/` 只放 Zod 契约与纯数据。
- 客户端用 React Native 原语（`View`、`Text`、`Pressable`、`TextInput`）与 `@getpaseo/plugin/client/ui` 的 `FlatList`/`ScrollView`/`Modal`，不要使用 DOM 元素、`className`、`window`、`document`、`localStorage`。
- 改代码后必须 `paseo plugin reload session-hub`，并在浏览器里刷新 Paseo 页面（客户端插件 bundle 在页面加载时求值）。

## 已知限制

- 会话索引由客户端心跳驱动：没有任何 Paseo 客户端打开时不会同步，下次打开几秒内补齐。
- 会话搜索不索引工具调用与 reasoning；搜索为子串匹配，短关键词可能命中较多。
- 时间筛选是会话级筛选，不是逐条消息过滤；「仅看收藏」与时间/项目/目录同效。
- 写盘按会话分片增量进行；极端大的单会话每次变化仍会整体重写该分片。
- 文件浏览器为只读预览，无语法高亮、无编辑/保存、无新建/重命名/删除；单文件最大预览 64 KB，内容搜索跳过二进制与 >1 MB 文件，并有 80 文件 / 5000 扫描 / 4 秒上限；若把家目录当作项目搜索，会自动跳过 `Library`、`.Trash` 等系统目录。
- 窄屏/手机布局按 `layout.compact` 实现并在 Web 端验证，尚未在真实 iOS/Android 客户端逐一实测。
- 桌面端 App 需要 ≥ 0.22.4（旧版 0.19.3 不加载该插件）。

## 许可

本项目暂无 LICENSE 文件；如需使用或转载，请先联系作者。

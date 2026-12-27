# Session Hub · 会话收藏与搜索（Paseo 插件）

为 [Paseo](https://paseo.sh) 增加**会话收藏/备注**、**全文搜索（标题 + 备注 + 用户/助手消息正文）**、**时间与项目筛选**，以及可在输入框上方**一键插入的常见文案**。

> English overview for the plugin registry: [OVERVIEW.md](OVERVIEW.md) · 中文：本文件

![会话搜索与筛选界面](assets/screenshot-search.png)

## 功能特性

- **全文搜索**：搜索范围包括会话标题、备注、所有用户消息与助手消息正文；多个关键词用空格分隔为 AND；不区分大小写；中文无需分词即可匹配。
- **时间筛选**：1 天 / 3 天 / 7 天 / 30 天 / 全部，**默认最近 3 天**，按会话最新一条消息时间判断（空搜索的会话列表与关键词搜索共用同一筛选）。
- **项目筛选**：按 Paseo 项目（project）筛选，支持**单个或多选**，默认「全部项目」。
- **目录筛选**：按会话的实际工作目录（cwd）支持单个或多选，默认「全部」；列表中的家目录会缩写为 `~`。
- **文件类型筛选**：从会话消息正文**以及工具调用条目**（Read/Edit/Write/Shell 等工具的参数与输出中出现的文件路径/扩展名）识别文件扩展名（如 `.ts`、`.go`、`.json`、`.md` 等常见代码/配置/文档/媒体类型），支持多选、任一命中；会话卡片与搜索结果显示类型徽标（最多 4 个，其余显示 `+N`）。这是基于文本/工具调用内容的启发式识别（忽略 URL 与域名；`go.mod`/`go.sum` 记为 `go`）。工具调用内容本身**不会**进入关键词全文索引，只用于提取文件类型；也不读取工作区实际文件。
- **收藏与备注**：在任意会话输入框上方点「收藏」胶囊即可收藏；再次点击可编辑备注或取消收藏；备注本身也参与搜索并高亮。
- **常见文案**：维护一组常用提示词文案，在会话输入框上方点「文案」胶囊快速选择，插入当前输入框（不会自动发送）；支持自由新增、编辑、删除。
- **会话 Fork**：输入框上方「Fork」胶囊（在收藏与文案之间）或空搜索列表 / 搜索结果卡片上「收藏」后面的 Fork 按钮，基于当前会话上下文在同一工作区创建新会话并尝试自动打开；沿用原 provider/模型/thinking，不继承原会话权限模式。
- **空搜索浏览**：刚进入页面或搜索框为空时，直接按**最后一次 AI 回复时间倒序**展示会话列表（每张卡片显示消息数、标题、项目/provider/最后回复时间、备注和最后 AI 回复预览），同样支持时间、项目、仅看收藏筛选，并能直接打开会话、收藏或编辑备注。
- **点击跳转**：搜索结果卡片、匹配片段或「打开会话」按钮都会跳到对应会话。
- **本机运行、无外网请求**：索引与配置都保存在 daemon 主机的插件数据目录，不使用任何外部服务，也没有遥测。

## 环境要求

- Paseo daemon 与 Paseo 客户端（网页 / 桌面）版本 **≥ 0.22.4**。插件清单声明 `requirements.paseo: ">=0.22.4"`，daemon 和客户端都会检查。
- daemon 上需启用插件（`pluginsEnabled: true`）。
- 插件没有运行时 npm 依赖，也不需要构建步骤：只用到 Paseo 宿主提供的模块（`@getpaseo/plugin`、React、React Native、`@tanstack/react-query`、`zod`），TypeScript 由 Paseo 直接编译。

## 安装

### 1. 从 Paseo 插件市场安装（审核通过后）

```bash
paseo plugin add mafulong/session-hub
```

（`owner/slug` 以 [paseo.sh/plugins](https://paseo.sh/plugins) 上的上架记录为准。）

### 2. 直接从 GitHub 安装

```bash
# 最新 main
paseo plugin add git:mafulong/paseo-session-hub

# 或固定到某个 commit / tag
paseo plugin add git:mafulong/paseo-session-hub --ref 8eb60fc55eed84e8371731dea8380fcff66f645e
```

Git 来源的更新是手动的：需要新版本时重新提交新的 commit，或在插件市场记录里更新版本。

### 3. 本地目录安装（开发）

```bash
git clone https://github.com/mafulong/paseo-session-hub.git
paseo plugin install /绝对路径/paseo-session-hub
```

### 4. 首次启用与授权

1. 确认 daemon 已开启插件总开关。配置文件是 daemon home 下的 `config.json`（默认 `~/.paseo/config.json`）：

   ```json
   {
     "pluginsEnabled": true
   }
   ```

   改完后执行 `paseo reload --json`（或直接执行 `paseo plugin install ...`，安装命令会引导处理）。也可以在客户端「设置 → 插件」里开启。

   > 注意：插件是受信任、无沙箱的代码。daemon 端插件代码可以访问 daemon 主机的文件、进程与网络；客户端插件代码运行在 Paseo 应用内。请只安装你信任的插件。

2. 打开 Paseo 客户端（网页或桌面），第一次会弹出「允许在此应用中运行此插件？」，点「允许」。
3. 确认插件在运行：

   ```bash
   paseo plugin ls
   # PLUGIN        STATUS   ENABLED ...
   # session-hub   running  yes
   ```

## 使用指南

### 入口一览

| 入口 | 位置 | 作用 |
| --- | --- | --- |
| 侧边栏顶部「收藏与搜索」行 | 左侧边栏最上方（书签图标 + 文字） | 打开搜索与收藏页面 |
| 「收藏 / 已收藏」胶囊 | 每个已打开会话的输入框上方 | 一键收藏；已收藏时点击打开备注弹层 |
| 「Fork」胶囊 | 每个已打开会话的输入框上方（收藏与文案之间） | 基于当前会话上下文创建新会话并打开 |
| 「文案」胶囊 | 每个已打开会话的输入框上方 | 打开常见文案列表并插入输入框 |
| 命令面板 ⌘K / Ctrl+K | 输入「会话收藏」或「文案」 | 打开搜索页或文案管理页 |
| 快捷键 `Mod+Alt+F`（macOS 为 ⌥⌘F） | 全局 | 打开搜索与收藏页面（可在 设置 → 快捷键 中修改） |

> 新建工作区的草稿页没有已有会话，因此不会显示「收藏 / 文案」胶囊；搜索页和文案管理仍可从侧边栏顶部与命令面板打开。

### 搜索与筛选

- **关键词**：输入即搜（约 220ms 防抖）。空格分隔多个词必须全部命中；匹配不区分大小写。中文按子串匹配，无需空格分词。注意这是子串匹配，例如搜 `hi` 也会命中英文单词 `thinking` 中包含的 `hi`。
- **搜索范围**：会话标题、备注、用户消息与助手消息正文。标题命中权重最高，其次备注，最后消息正文；同分按会话更新时间倒序。
  - 没有标题的会话会用「首条用户消息的前 72 个字」作为兜底标题展示与搜索；再没有则显示「未命名会话」。
- **时间筛选**：可选 1 天 / 3 天 / 7 天 / 30 天 / 全部，**默认最近 3 天**。
  - 判定依据是「会话最新一条消息的时间」，而不是 agent 元数据更新时间（避免 agent 被重新打开或 daemon 重启后旧会话被误判为最近活跃）。
  - 回退顺序：最新消息时间 → `lastUserMessageAt` → `updatedAt`。没有可用时间的会话在开启时间筛选时会被排除。
  - 时间过滤作用在**会话级**：会话在窗口内有活动即入选，入选后它所有的匹配消息片段都会展示（包括更早的消息）；只有标题或备注命中、但会话本身不在时间窗口内的会话**不会**出现。
- **项目筛选**：列出所有有已索引会话的项目（来自 Paseo 的 `projectKey` / `projectName` 元数据；读不到时回退到 `cwd` 目录名）。默认「全部」表示不限制；点选一个或多个项目 chip 可单选/多选，再点一次取消选中；点「全部」清空选择。不同项目重名时 chip 会附带完整路径区分。
- **目录筛选**：列出所有有已索引会话的 cwd（实际工作目录），家目录前缀显示为 `~`；多选任一命中，点「全部」清空。
- **文件类型筛选**：列出索引中识别出的文件扩展名（按会话数降序、同数量按字母序），chip 显示为 `.ts`、`.go`、`.json` 等；多选为任一类型命中，点「全部」清空。来源有两部分并合并：每条用户/助手消息正文，以及该会话的每个 `tool_call` 条目（递归扫描工具参数/输出里的字符串，每个字符串最多扫描前 20,000 字符，含文件路径、命令、代码片段等，深度上限 7）。识别的扩展名来自固定白名单（`server/core.ts` 的 `KNOWN_FILE_EXTENSIONS`，约 130 种常见代码/配置/文档/媒体/数据格式，另把 `go.mod`/`go.sum` 记为 `go`），大小写不敏感；URL 会先被剔除，所以域名不会被当成扩展名。工具调用内容不进入关键词搜索索引。
- **工具类型补扫**：旧版本缓存的分片没有 `toolFileTypes` 字段，升级后加载时保留已有消息并把同步游标重置为空，下一轮心跳会自动重新走一遍时间线（只用于补扫工具类型，消息按 seq 去重不会重复），完成后写回分片。
- **组合与重置**：时间、项目、目录、文件类型、仅看收藏、关键词全部可叠加（项目、目录、类型、收藏为 AND，同组多选为 OR，关键词各词为 AND）。任一筛选偏离默认值时顶部会出现「重置筛选」按钮，一键恢复「最近 3 天 + 全部项目/目录/类型 + 取消仅看收藏」。
- **仅看收藏**：只看已收藏会话的匹配结果（与关键词、时间、项目同时生效）。
- **结果信息**：顶部显示「找到 N 个会话 · 最近 3 天 · 全部项目 · 耗时 X ms」。最多返回 60 个会话，每个会话最多 3 条消息片段；片段关键词高亮；每条片段标出角色（你 / 助手）与相对时间。
- **点击跳转**：点结果卡片标题区、任意匹配片段或「打开会话」按钮都会打开对应会话。
- **空搜索时的会话列表**：搜索框为空时不搜索关键词，而是按「最后一次 AI 回复时间」倒序列出会话。每张卡片显示：已归档/已收藏标记、消息条数、标题、项目 · provider · 最后回复时间、备注（如有）、最后一条 AI 回复的预览（前 220 字，空白折叠）。卡片上可「打开会话」「收藏 / 取消收藏」，已收藏的会话还有「编辑备注」。
  - 排序时间 = 最新一条助手消息的时间；如果会话还没有助手回复，则回退到会话最新消息时间 / `lastUserMessageAt` / `updatedAt`（此时没有回复预览）。
  - 时间（默认仍为最近 3 天）、项目、目录、文件类型、仅看收藏筛选都会作用在这个列表上；取消「仅看收藏」查看全部会话，勾选后只看收藏。
- **索引状态与刷新**：顶部显示「已索引 x/y 个会话 · N 条消息」，索引进行中显示剩余进度；点「刷新索引」会立刻触发一轮同步。
- **空结果提示**：会提示当前的时间/项目/收藏筛选条件，方便放宽筛选。

### 收藏与备注

- 在任意已打开会话的输入框上方点「收藏」胶囊：立即收藏并提示。
- 胶囊变为「已收藏」后再点：弹出小面板，可编辑备注、保存、取消收藏，或打开「收藏与搜索」页面。
- 收藏会话通过顶部的「仅看收藏」筛选查看（搜索框为空时为收藏会话列表，输入关键词时为只在这些收藏里搜索）；排序与普通会话列表一致，按最后一次 AI 回复时间倒序。每张卡片可以「打开会话」「取消收藏」「编辑备注」。
- 备注是自由文本（上限 5000 字符，保存时去掉首尾空白）；搜索会匹配备注并高亮。
- 收藏的会话即使之后从 daemon 被删除，仍保留在收藏列表里（标题使用收藏时的快照），可手动取消收藏。

### 会话 Fork

- **触发**：会话输入框上方的「Fork」胶囊，或空搜索列表 / 搜索结果卡片上「收藏」后面的「Fork」按钮。
- **行为**：
  1. 用插件索引中该会话的标题、cwd 和用户/助手消息正文构造 `chat_history` 文本附件：`<chat-history-summary>\nChat history from a previous Paseo session.\nSource session: <标题>\nSource directory: <cwd>\n\nUser: ...\nAssistant: ...\n</chat-history-summary>`。超过 60,000 字符时从最新消息往前保留、开头加 `[Earlier messages omitted]`；第一条就超长时会在中间截断并标记 `[Message truncated]`。
  2. 读取原会话当前快照，沿用其 provider、模型（`provider/model`）与 thinking 选项；**不继承**原会话的权限/审批模式（例如 bypass），新会话使用默认权限设置，避免自动放大权限。
  3. 在原工作区调用 `workspaces.ref(workspaceId).agents.create` 创建新会话，标题为 `Fork · <原标题>`（最长 80 字符）；首条消息是附在该附件上的简短等待提示词（`FORK_WAIT_PROMPT`），让模型收到上下文、简短确认后等待你的下一条指令。原工作区不可用时会回退为用原 cwd 创建新工作区。
  4. 成功后提示「已创建 Fork 会话：<标题>」并尝试自动打开：胶囊通过 `paseo://h/<host>/agent/<新会话ID>` 链接跳转，卡片通过页面导航直接打开；失败时可在侧边栏手动找到新会话。
  5. 新会话会像普通会话一样在下一轮同步心跳进入索引。
- **注意**：
  - Fork 会在目标模型上**实际发起一轮对话**（等待确认提示词），消耗一次模型调用并产生一条助手回复。
  - 上下文只来自插件的对话正文索引，不包含 reasoning、工具调用参数/输出和子代理内容；原会话尚未完成索引或已被删除时 Fork 会报错。
  - 如果原会话处于 bypass 等免审批模式，Fork 出的新会话仍回到默认权限模式。

## 常见文案（Prompt 文案）

- 在任意已打开会话输入框上方点「文案」胶囊：弹出常见文案列表（标题 + 两行内容预览）。
- 点选任意一条：将该文案插入当前会话输入框的光标位置（替换选中文本），聚焦输入框，关闭弹层，并提示「已插入文案：<标题>」。**只修改输入框草稿，不会自动发送消息。**
- 管理入口（均可进入「常见文案」页面）：
  - 文案弹层底部「管理 / 新建文案」；
  - 搜索页顶部「文案」按钮；
  - 命令面板（⌘K）→「打开常见文案管理」。
- 管理页支持**新建**（标题 ≤ 80 字，内容 ≤ 5000 字，均不能为空）、**编辑**、**删除**。
- 首次运行会预置一条示例：标题 `代码 Review`，内容 `代码review, 不要过度设计和改动，确保逻辑正确。`。把文案全部删除后列表保持为空，不会再次自动预置。
- 文案列表按添加顺序展示，新增的排在最下面。

## 数据与存储

所有数据位于 daemon 主机的插件数据目录：

```
~/.paseo/plugin-data/session-hub/        # 或 $PASEO_HOME/plugin-data/session-hub/
├── agents/                              # 按会话分片的索引缓存（每个会话一个 gzip JSON）
│   └── <encodeURIComponent(agentId)>.json.gz
├── favorites.json   # 收藏与备注（用户数据）
└── templates.json   # 常见文案（用户数据）
```

- `agents/<id>.json.gz`：每个会话独立一个 gzip 压缩分片，内容为 `{ "version": 2, "savedAt": "...", "agent": { ... } }`，`agent` 里保存标题、cwd、projectKey/projectName、provider、状态、归档时间、更新时间、同步游标（epoch/maxSeq/olderCursor 等）、`toolFileTypes`（工具调用里提取的扩展名缓存）、合并后的 `fileTypes`，以及消息数组（`seq`、`role`、`text`、`ts`）。它只是 Paseo 时间线的缓存，可以随时从 Paseo 重建。
- `fileTypes` 在加载时会从消息正文重新计算（升级白名单后旧缓存也能生效），不需要手动重建。
- **只写变化的会话**：同步或元数据变化时只把对应会话标记为脏，写盘时仅重写这些会话的分片；未变化的分片不会被触碰（内容与 mtime 均不变）；会话被删除时对应分片会一起删除。写盘为异步 gzip（level 4）+ 临时文件 rename，600ms 防抖，多次改动合并到一次写入。
- **旧版迁移**：如果旧版单文件 `index.json` 存在且 `agents/` 中还没有分片，启动时会同步读取旧索引并把所有会话标记为待写，写盘完成后删除旧 `index.json`；之后只使用分片。分片存在时不会再用旧文件。
- `favorites.json`：`{ "version": 1, "favorites": { "<agentId>": { "note", "createdAt", "updatedAt", "titleSnapshot" } } }`。
- `templates.json`：`{ "version": 1, "templates": [ { "id", "title", "text", "createdAt", "updatedAt" } ] }`。
- 所有写入都走「临时文件 + rename」的原子替换（分片为二进制压缩写）；如果某个分片、旧 `index.json`、`favorites.json` 或 `templates.json` 解析失败（非「文件不存在」错误），会先重命名为 `*.corrupt-<时间戳>` 保留现场，再按空数据/空会话启动（`templates.json` 会重新预置默认文案）。

### 索引包含什么、不包含什么

- **已索引**：会话标题、cwd / 项目 / provider 元数据、归档状态、更新时间、用户消息与助手消息正文（`user_message` / `assistant_message`）。
- **不索引（关键词全文检索）**：reasoning / 思考内容、工具调用（名称、参数、输出）、错误通知等非对话项、子代理会话、非文本附件内容（图片等只索引文字）。注意工具调用虽不参与关键词搜索，但其中的文件扩展名会被扫描用于「文件类型」筛选。
- **范围**：包含归档会话与后台 agent（界面上归档会话会显示「已归档」标记）。只索引 Paseo 自己的 agent 列表；从未进入 Paseo 的外部 agent 会话（例如只在 Cursor / Claude 历史里存在的会话）不会出现，除非通过 Paseo 导入为 agent。
- **长度上限**：单条消息正文最多保存 50,000 字符，超出部分截断。

### 索引何时更新（同步机制）

因为 Paseo 0.22.4 的插件服务端进程没有常驻的 Paseo SDK 客户端，同步由**打开着的 Paseo 客户端**驱动：

1. **触发**：打开已启用并允许该插件的 Paseo 客户端（或插件页面打开）时，客户端立即调用一次 `hub.sync`。
2. **全量回填（首次）**：每次 `hub.sync` 有约 1.2 秒时间预算（每页 300 条、每次最多 6 页），从时间线尾部往回逐页拉取；还没完成时客户端约每 60ms 续一次，直到完成。完成后退避为**每 5 秒一次心跳**。
3. **增量更新**：心跳里先拉取 agent 列表并对比元数据（标题、更新/归档时间、项目变化）。更新的会话会触发一次尾部拉取，只取 `seq > 已索引最大 seq` 的新消息。
4. **钩子加速**：`agent.turn.after`、`agent.create.after`、`agent.archive.after` 会把对应会话标记为脏；下一轮心跳（≤5 秒内）优先处理。
5. **重置与回滚**：如果同一会话的 timeline `epoch` 变化，或出现 `reset` / `gap` / `staleCursor` / `retirements`，或序号窗口变小（回滚），该会话的消息会整体重建。
6. **失败退避**：某个会话拉取失败会记录错误并退避 15 秒后再重试，不影响其它会话。
7. **重启**：daemon 重启或插件重载后直接从 `index.json` 读取，只补拉变化的会话，不重扫全部历史。
8. **无人打开时**：没有 Paseo 客户端打开时索引暂停；这期间的新消息会在下次客户端连接后的心跳中几秒内补上。

### 项目与时间的实际取值

- 项目筛选使用 Paseo 返回的 `projectKey` / `projectName`（一个项目下的多个 worktree / 会话属于同一项目）；旧索引没有项目字段时先用 `cwd` 兜底，下一轮同步会补全。
- 时间窗口以搜索发起时的服务器当前时间为准（daemon 本地时钟）。

## 性能

- 索引常驻内存；每条消息在加载/入库时预计算小写文本用于子串匹配，搜索不再重复 `toLowerCase`。
- 时间窗口与项目过滤在关键词匹配前先剪枝；只有命中会话的前 3 条消息会生成片段和高亮区间。
- 基准（`npm test` 内置）：20,000 条消息 / 约 217 万字符，单次搜索约 3–5 ms。
- 写盘按会话分片增量进行（600ms 防抖、异步 gzip）；某个会话变化时会整体重写该会话分片，因此极端大的单会话每次变化仍有固定的压缩与写入成本（基准：2 万条消息的大分片重写约 33 ms）。
- 存储基准（`test/hub` 同款逻辑的压测脚本）：1 个 20,000 条消息的大会话 + 5 个 200 条消息的小会话，共 21,005 条消息：首次全量同步 127 ms，首次写 6 个分片 37 ms（压缩后共约 307 KB），追加 5 条消息的增量同步 8 ms + 仅重写大会话分片 33 ms，重载全部索引 53 ms，搜索 6 ms。迁移实测：旧 `index.json` 58.6 KB → 4 个分片共约 25.7 KB（约省 56%）。

## 插件接口（RPC）

所有 RPC 定义在 `shared/contracts.ts`，由 daemon 端插件进程处理：

| RPC | 输入 | 输出 |
| --- | --- | --- |
| `hub.search` | `{ query, favoritesOnly?, limit?, days?, projects?, directories?, fileTypes? }`，`days` 省略默认 3，`null` 表示不限时间 | `{ terms, totalSessions, tookMs, sessions }`（每个 session 含 `fileTypes`） |
| `hub.facets` | `{}` | `{ directories: [{ key, label, cwd, sessionCount, lastActiveAt }], fileTypes: [{ type, sessionCount, lastActiveAt }] }` |
| `hub.fork` | `{ agentId }` | `{ agentId, title, workspaceId }`：基于该会话上下文创建新会话（工作区不可用时回退新建工作区，'workspaceId' 为 null） |
| `hub.sessions` | `{ favoritesOnly?, days?, projects?, directories?, fileTypes?, limit? }`，按最后 AI 回复时间倒序返回会话摘要 | `{ totalSessions, tookMs, sessions: [{ agentId, title, cwd, project, provider, status, archived, updatedAt, lastReplyAt, lastReplyPreview, fileTypes, favorited, note, messageCount }] }` |
| `hub.sync` | `{ budgetMs? }` | `{ pending, totalAgents, indexedAgents, totalMessages, changed }` |
| `hub.status` | `{}` | `{ totalAgents, indexedAgents, totalMessages, pending, syncing, lastSyncAt }` |
| `hub.projects` | `{}` | `{ projects: [{ key, name, cwd, sessionCount, lastActiveAt }] }` |
| `hub.favorites.list` | `{}` | `{ favorites }` |
| `hub.favorites.set` | `{ agentId, note }` | `{ favorite }` |
| `hub.favorites.remove` | `{ agentId }` | `{ removed }` |
| `hub.templates.list` | `{}` | `{ templates }` |
| `hub.templates.save` | `{ id?, title, text }`，无 `id` 为新建 | `{ template }` |
| `hub.templates.remove` | `{ id }` | `{ removed }` |

服务端还会监听 `agent.turn.after` / `agent.create.after` / `agent.archive.after` 钩子标记脏会话。

## 项目结构

```
paseo-plugin/ (repo: paseo-session-hub)
├── paseo-plugin.json          # 插件清单（名称、描述、media、requirements、zh-CN 翻译）
├── package.json
├── tsconfig.json
├── OVERVIEW.md / OVERVIEW.zh-CN.md   # 插件市场说明（英/中）
├── assets/screenshot-search.png      # 市场截图
├── index.client.tsx           # 客户端入口：注册页面、侧边栏入口、胶囊、动作、命令面板
├── index.server.ts            # 服务端入口：注册 RPC 与钩子
├── shared/contracts.ts        # 共享 Zod RPC 契约与类型
├── server/
│   ├── core.ts                # 纯逻辑：时间线游标状态机、片段/高亮、搜索/过滤排序、文件类型识别、Fork 上下文构造
│   ├── fork.ts                # 会话 Fork：构造 chat_history 附件并用 SDK 创建新会话
│   └── hub.ts                 # 索引分片存储、增量同步、项目/目录/类型过滤、收藏与文案
├── client/
│   ├── hub-screen.tsx         # 搜索 + 收藏页面
│   ├── favorite-pill.tsx      # 输入框上方「收藏」胶囊与备注弹层
│   ├── fork-pill.tsx          # 输入框上方「Fork」胶囊
│   ├── favorites.ts           # 收藏查询/操作 hooks、索引同步心跳
│   ├── template-pill.tsx      # 输入框上方「文案」胶囊与插入弹层
│   ├── templates-screen.tsx   # 常见文案管理页面
│   ├── templates.ts           # 文案查询/操作 hooks
│   └── format.ts              # 相对时间与高亮区间工具
└── test/
    ├── core.test.ts           # 核心逻辑单测 + 性能基准
    ├── hub.test.ts            # 同步/搜索/筛选/分片存储/迁移/收藏/文案集成测试
    └── fork.test.ts           # Fork 创建与回退/错误路径单测
```

## 开发与调试

```bash
npm install            # 仅安装开发/类型依赖
npm run typecheck      # tsc --noEmit
npm test               # 编译并运行 test/core.test.ts 与 test/hub.test.ts
```

安装为本地目录插件后，修改代码并执行：

```bash
paseo plugin reload session-hub   # 热重载插件（不要重启 daemon，避免打断会话）
paseo plugin logs session-hub     # 查看插件 stdout/stderr
paseo plugin ls                   # 确认状态 running
```

注意：
- Paseo 会把客户端代码打成一个 bundle，客户端只能导入 `@getpaseo/plugin` 及其 `/client`、`/client/ui` 子入口、`react`、`react-native`、`@tanstack/react-query`、`zod`；不能导入 Node 模块或 `server/` 代码。服务端不能导入 `client/` 或 React。`shared/` 只放 Zod 契约与纯数据。
- 客户端代码需同时兼容桌面、网页、iOS/Android：只使用 React Native 原语（`View`、`Text`、`Pressable`、`TextInput`）与 `@getpaseo/plugin/client/ui` 的 `FlatList` / `ScrollView` / `Modal` 等，不要使用 DOM 元素、`className`、`window`、`document`、`localStorage`（仓库内测试用 grep 自查）。

## 已知限制

- 索引完全由客户端心跳驱动：没有任何 Paseo 客户端打开时不会同步（下次打开后自动补）。
- 不索引工具调用内容与 reasoning；搜索是子串匹配而非分词/模糊匹配，单字或很短的关键词可能命中很多无关内容。
- 时间筛选是会话级筛选，不是逐条消息按时间过滤。
- 「仅看收藏」与时间、项目筛选同时生效：空搜索 +「仅看收藏」只列出窗口内符合条件的收藏会话。
- 文件类型过滤是文本启发式识别：扫描消息正文与工具调用中的字符串，只识别白名单中的扩展名（非常见扩展名会被忽略），不读取工作区真实文件；很长的工具输出每个字符串只扫描前 20,000 字符；也可能误识别恰好以白名单扩展名结尾的非文件文本（例如 `foo.score` 这类极少数字符串）。
- 窄屏 / 手机布局按 `layout.compact` 与横向滚动实现，并在 Web 端验证；尚未在真实 iOS / Android 客户端上逐一实测。
- 桌面端 App 需要 ≥ 0.22.4（0.19.3 等旧版不会加载该插件）。
- 使用本地目录安装时，插件清单的 `requirements.paseo` 会同时校验 daemon 与客户端版本。

## 许可

本项目暂无 LICENSE 文件；如需使用或转载，请先联系作者。

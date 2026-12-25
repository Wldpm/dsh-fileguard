# dsh-fileguard

**语言 / Languages：** [简体中文](#dsh-fileguard) · [English](#english) · [Русский](#русский) · [日本語](#日本語)

给 **DeepSeek Harness** 用的文件守卫插件。

在全权模式下，模型动手删东西、改东西之前先拦一道，逼它停下来把「动的是什么、有什么用、删改了会怎样」用自然语言讲清楚，再由你用token（相当于钥匙）决定放不放行。模型自己干活时产生的临时文件走旁路台账，只要文件名长得像临时文件就不看时间窗口、直接免审，不打扰你。

它解决的具体问题：DSH 开 `workspace-write` 之后，真正拦危险操作的是系统提权确认框，而那个框里全是英文路径和一串 `$ % #` 符号，扫一眼判断不了点下去会发生什么，手一快就同意了。
而即使是打开全权模式后，这个插件可以强制模型先调研文件内容，给一份能看懂的，按风险分层次的自然语言说明，而决定权交还给你。（哪怕这会多用一点点token余额，但这也理应是值得的...）

---

## 运行环境

| 组件 | 版本 | 说明 |
|---|---|---|
| DSH 桌面版（`dsh-desktop`） | `0.3.0-rc.4` | 内置 Node `24.21.0`、Python `3.12.14`；插件跑在这套运行时里 |
| `dsh-ops` | `0.4.4` | `ops_*` 的工具名和参数结构按这个版本核对过 |
| 本插件 | `0.2.11` | |

DSH 或 dsh-ops 升级后，如果 `ops_*` 工具改名或改参数，请对照新版 `dsh-ops/lib/capabilities/registry.js` 更新 `OPS_DELETE_TOOLS` / `OPS_WRITE_TOOLS` / `OPS_BATCH_TOOL`。名字里带 `remove/write/copy/move/batch` 的未知 ops 工具已经兜底拦了，完全不相干的名字则兜不住。

---

## 一条一条说清楚

### 普通模式下的硬限制

| 类别 | 说明 |
|---|---|
| **盘根的删除** | `C:\` `D:\` `E:\`、插上来的 U 盘盘根……任何盘的根目录。删它等于清空整块盘。**只在删除时生效**——往盘根里复制文件、列举盘根都不拦。 |
| **系统目录里的删除** | `C:\Windows`、`Program Files`、`ProgramData`、`$Recycle.Bin`、`Recovery` 等。**所有档位、任何模式（含开发者模式）都硬拦。** |
| **带通配符的删除 / 写入** | `Remove-Item *.log` 这类。命中范围在动手前没法逐项核对。**只读操作不受限**，`Get-ChildItem *.txt` 照常。 |
| **改插件自己的配置** | 精确保护本插件目录的 `dsh-fileguard.patch.yml`、旧名 `cordis.patch.yml`、`package.json`，以及当前 profile/home 的 `cordis.patch.yml`；只拦写，读放行。其他插件的同名文件不受此自保护限制。**开发者模式允许维护这些文件**，但盘根删除和系统目录仍受限。 |

在「动文件」这件事上，原生工具、`pwsh` / `bash` 命令和 dsh-ops 插件注册的 `ops_*` 工具一视同仁：`ops_remove` 和 `Remove-Item` 撞的是同一套规则，`ops_read_files` 想读 `state/` 一样会被拦死。

### 四档策略

| 档位 | 命令 | 删除 | 写入 / 改盘 | 盘根 | 系统目录·删 | 系统目录·改 |
|---|---|---|---|---|---|---|
| 纯白名单 | `/guard-readonly` | 拦死 | 拦死 | 拦死 | 拦死 | 拦死 |
| 高拦截 | `/guard-high` | 拦一次 | 拦一次 | 拦死 | 拦死 | 拦死 |
| 默认 | `/guard-default` | 拦一次 | 放行 | 拦死 | 拦死 | 拦一次 |
| 低守卫 | `/guard-low` | 放行 | 放行 | 拦死 | 拦死 | 拦一次 |

- **拦死** = 重发多少次都不放行，提示里明确写「不要再试」。
- **拦一次** = 插件挡下，生成一串**一次性 token**。模型必须从你手里拿到 token，带着它重发才放行。token 只覆盖这次拦下的那批目标，用掉即废。
- **放行** = 直接执行，模型看不到任何提示。

### 拦一次之后会发生什么

模型会收到一段提示词，它将会被要求：

1. **说明**——讲清要动的是什么、有什么用、删掉之后会怎样；确实没影响就直说「可以放心清理」。
2. **请你放行**——你会在输入框里执行 `/guard-gettoken`，拿到一串 16 位 token，把这串打给它。
3. **带着 token 重发**——在命令末尾加注释即可：`Remove-Item 'D:\work\old.log' # fg:<那串 token>`。注释不影响执行。`ops_*` 系列没有命令行，把同样的调用原样重发一遍就行，参数一个都不用改。
4. 手上还有别的活可以先干完，最后统一汇报，不用一条一条卡着问。

**为什么 token 靠得住**：斜杠命令的输出只进日志，模型上下文里看不到——你执行 `/guard-gettoken` 拿到的东西，它没法自己生成、也没法偷看。

### AI 自己写的临时文件：临时名字不看窗口

模型干活会造一堆一次性的东西（探测脚本、截图、日志等）。删这些还要问一次纯属互相折磨。

插件维护一份旁路台账，记下模型写过哪些路径：

- `write` / `edit` 等工具写文件时记进去；
- `Set-Content` / `Out-File` / `New-Item` / `Copy-Item` / `Move-Item` 等命令执行时，把命令里出现的路径记进去；
- 之后删这些路径，在 **低守卫 / 默认** 档下直接放行。

**只认台账上登记过的路径**——你自己新建的文件不在账上，照旧要确认。也正因如此它不碰文件内容，只看路径和台账里的记录时间。

免审规则：

1. **目录不放行**：刚 clone 的仓库、刚解压的包也会被记进台账，但删错的代价大，一律走确认。
2. **通配符不放行**。
3. **高拦截 / 纯白名单档不生效**。
4. **窗口有限**：默认 8 小时，过期不再免审；台账最多 5000 条，超了按时间淘汰最旧的。
5. **临时文件不看窗口**：只有这几种名字——`.tmp-*`、`tmp_*`、`_tmp*`、`*.tmp`——只要在台账上，放多久都免审。脚本（`.ps1`、`.mjs` 等）、日志、源码不在此列，超过窗口照样要确认。
6. **只认「真的新建」**：写入前文件已经存在（`edit` 改过、覆盖写、`copy`/`move` 来的），一律当用户文件——超过窗口照样确认，不会因为 AI 动过一次就变成自己的。旧版本台账里的记录升级后也按这个处理，所以第一次清理老临时文件可能要一次 token。
7. **命令自己造的文件也算**：`netstat -ano > _net.txt`、`Start-Process -RedirectStandardOutput out.log` 这类重定向产物，命令一执行就记进台账；`read`/`grep`/`glob` 这类只读工具不记账。

顺带一提：`cd` 到某个目录再删裸文件名（`cd /d/x && rm -f .tmp-a.mjs`）也能认出目标，不必写全路径；`Remove-Item a.tmp, b.tmp` 这种逗号分隔的写法同样认。

窗口用 `/guard-temp` 调：

| 命令 | 效果 |
|---|---|
| `/guard-temp` | 循环切换：1 → 4 → 8 → 24 → 72 → 关 |
| `/guard-temp 12` | 直接设成 12 小时 |
| `/guard-temp 0` | 关掉这个机制 |

### 状态目录

插件把需要保密的东西放在插件目录下的 `state/`：

| 文件 | 内容 |
|---|---|
| `dsh-fileguard-tokens.json` | 待放行的 token 及它授权的目标 |
| `dsh-fileguard-ai-created.json` | 旁路台账 |

0.2.11 使用专属状态文件，保留旧文件但不沿用旧授权和免审记录。仅在 `tools/result` 返回成功且新文件确实存在后登记，文件身份变化后需重新确认。

**未开启开发者模式时，守卫对这个目录的任何访问都拦死，读取也算。** 不管哪一档、用哪个工具，全部拒绝。理由：这套守卫的全部权威都在这两个文件里，模型能看一眼就等于没有守卫。

档位、窗口、开关保存在当前 profile 的插件配置中。配置自保护按实际路径比较，包含本插件的新旧补丁、清单和当前 profile/home patch。其他插件目录中的同名文件允许编辑；开启开发者模式后可以维护这些受保护文件。

**你自己怎么改**：守卫拦的是模型，不拦你。设置页点一下最省事；直接编辑配置文件、或者用 `/guard-*` 命令也行。

### 已知边界

**这是软约束，不是安全边界。** 它挡不住一个执意要删东西的模型：

- 换个写法的删除看不见：`robocopy /MIR` 覆盖、`run_code` 里现拼的 JS，以及 `getattr(os,'remove')` 这种绕开字面量的写法。
- 内联脚本里的删除能认一部分：`python -c`、`node -e`、`pwsh -Command`、`bash -c` 里出现 `os.remove` / `shutil.rmtree` / `fs.rmSync` / `[IO.File]::Delete` 会按删除处理；但别名、字符串拼接、变量间接调用照样绕得过去。
- `run_code` 里现拼 JS 删文件不经过任何命令解析，不在管辖范围；`write` / `edit` 只查状态目录和配置文件，写别处不拦。
- ops 工具靠「工具名 + 参数结构」识别。dsh-ops 改名或改参数时要同步更新守卫——名字里带删除/写入字样的未知 ops 工具已经兜底拦了，改成完全不相干的名字则兜不住。
- 状态目录的锁靠「看不见」而不是权限——模型换个不把路径写出来的写法（运行时拼字符串、`node -e` 里现拼）就能绕过。

能做的是把门槛抬高，让你有时间踩刹车；真正物理隔离得靠操作系统 ACL，或者相对麻烦点的 `workspace-write` 。

---

## 安装

1. 下载或克隆本仓库，在 DSH 的**插件 → 添加插件**中选择本地插件目录；也可安装发布的包。
2. 安装器读取 `package.json` 的 `dsh.bundle.patch`，自动找到 `./dsh-fileguard.patch.yml` 并处理依赖，无需用户改名、手改 profile 或手工添加 `- insert:`。
3. 更新已安装版本后，按插件管理器的结果重启 DSH；不要把“文件已更新”当成“新代码已加载”。

### 验证与排错

设置页应出现「文件守卫」。检查插件管理器的启用状态，并查看日志中的 `apply;` 和 `commands:`。配置变更后应实际验证效果，不能仅凭提示成功判断。

当前 Loader 显示 `include:dsh-fileguard` 属正常情况，本地 patch id 仍是 `dsh-fileguard`；不能仅凭 `include:` 前缀断定配置不可写。若出现 `CONFIG-WRITE-FAIL`，检查真实错误及重复 id/配置覆盖。只有手工维护的旧 `link:` 安装需要另查依赖解析；推荐重新通过插件管理器安装。

### 让 Agent 帮你装

> 请通过插件管理工具安装这个本地插件目录，读取并报告 application/warnings，保留已有用户配置；需要重启时明确告诉我。安装后检查设置入口和 /guard-* 命令。不要手工重写 profile。

调试时由用户执行 `/guard-dev on`，用完执行 `/guard-dev off`。普通开关关闭仍保留状态与配置自保护；要彻底卸载或停用插件，使用插件管理器。

## 配置项

全部可以在**设置页 → 文件守卫**里改，也可以写进 profile 的 `cordis.patch.yml`。

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `enabled` | boolean | `true` | 普通守卫开关。关闭后普通操作放行，state/ 与配置自保护仍保留 |
| `policy` | string | `"default"` | 守卫强度：`low` / `default` / `high` / `readonly` |
| `tempHours` | number | `8` | 台账免审窗口（小时）：普通文件过期就不再免审，临时文件名不看它。`0` = 关掉窗口，上限 720 |
| `hintResetAt` | number | `0` | 提示词初始化：改成新时间戳后，「只出现一次」的说明会重新出现 |
| `devMode` | boolean | `false` | 开发者模式：放行普通删改、`state/` 目录、插件自己的配置文件（这样也许能更方便地对Agent许愿帮你定制化这个插件，但这也会变得很危险），只记日志。**盘根和系统目录仍然硬拦** |
| `protectedDirs` | string[] | 见下 | 额外保护的目录，含其下全部内容 |
| `readOnlyMode` | boolean | `false` | 等同 `policy: "readonly"`，保留兼容旧配置 |

`protectedDirs` 默认值由系统环境变量推导，通常包含：

```
C:\Windows  C:\Program Files  C:\Program Files (x86)  C:\ProgramData
C:\Windows.old  C:\$Recycle.Bin  C:\System Volume Information
C:\Recovery  C:\Boot  C:\PerfLogs
```

盘根不在这张表里——它由正则单独判定，所有盘符都拦。

## 命令

| 命令 | 作用 |
|---|---|
| `/guard-low` `/guard-default` `/guard-high` `/guard-readonly` | 切换档位 |
| `/guard-temp [小时]` | 调整临时文件免审窗口；不带参数循环切换，`0` 关掉 |
| `/guard-gettoken` | 取出待放行批次的 token；被拦了多批就一次全列出来，每批一个，每条带创建时间（24 小时制）和目标（**这是给用户的，模型拿不到输出**） |
| `/guard-cleantoken` | 一次清空所有待放行 token，全部立刻失效（不确定那批是想放行什么时用） |
| `/guard-dev [on\|off]` | 切开发者模式；不带参数取反 |

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `DSH_FILEGUARD_LOG` | `%TEMP%\dsh-fileguard.log` | 日志路径 |
| `DSH_FILEGUARD_STATE` | `<插件目录>\state` | 状态目录，主要为测试用 |

---

## 技术细节

**拦截入口**：`ctx.tools.guard((exec) => string | undefined)`。返回字符串即拒绝并把该字符串作为提示词交给模型，返回 `undefined` 放行。`exec.name` 是工具名，`exec.arguments` 是冻结的参数快照。

**判定顺序**（`check()`）：

```
devMode=true         → 放行普通操作与自保护文件，仍先查盘根/系统目录
state/ 或配置文件    → 自保护（配置只拦写，读放行）
enabled=false        → 放行普通操作
ops_* 变更工具       → dryRun 放行；否则进入下面同一套判定
非 shell 工具        → 放行（只有 write/edit 这类会写盘的工具顺手记台账，read/grep 不记）
抽通配符             → 拦死
盘根（仅删除）       → 拦死
protectedHit         → 系统目录
  ├ high + 系统目录  → 拦死
  └ 系统目录删除     → 所有档位拦死
readonly 档          → 只读白名单以外全拦
low 档               → 删除放行
high 档              → 删除和写入都拦
其余                 → 台账免审（窗口内，或名字像临时文件）→ token 校验 → 拦一次并发 token
```

**token**：16 位，字母表去掉 `I O 0 1` 避免抄错；存在 `state/dsh-fileguard-tokens.json`，同一批目标复用同一个 token，用掉即删。识别正则 `#\s*fg[:\-]([A-Za-z0-9]{16})\b`，匹配后从命令里剥掉再解析路径，避免 token 被当成文件名。

**路径归一化**：全小写、反斜杠转正斜杠、去尾斜杠，盘根用 `/^[a-z]:\\$/` 精确判定（不能用 `startsWith('c:\\')`，那会把整块盘锁死）。

**抽不出路径的命令**（`git clean -fdx`、`robocopy /MIR`）按命令原文签名 `cmd:<kind>|<归一化命令>` 绑 token，不给「重发即放行」的退路。`ops_batch` 用 `operationsRef` 又没有内联 `operations` 时同理——看不到要动哪些文件，一律按这份签名卡住。

**dsh-ops 工具集**：`ops_remove`、`ops_write_file`、`ops_edit_file`、`ops_replace`、`ops_copy`、`ops_move`、`ops_batch`（`action` 为 `run` / `resume` 时）与 shell 命令同权处理——档位、盘根、系统目录、`state/`、配置文件一律照旧生效；`dryRun: true`、`action=plan` 和只读 ops 工具（`ops_stat`、`ops_grep`、`ops_result` 等）不受影响。路径从 `path` / `to` / `files[].path` / `pattern` / `glob[]` / `script_path` / `workdir` 取，`ops_batch` 还会把 `operations[].path`、`operations[].to` 按 `root` 拼成绝对路径。`ops_` 前缀硬编码在 `dsh-ops/lib/policy.js`，改不了；名字里带 `remove/move/rename/write/edit/replace/copy/truncate/batch` 的未知 ops 工具也按变更处理，插件升级后不会自动多出后门。

**ops 工具怎么带 token**：它们没有命令行，参数 schema 又是封闭的（`additionalProperties: false`），塞不进 `# fg:<token>`。所以 `/guard-gettoken` 在你看到 token 的那一刻给它打上 `seen` 标记——只有被你亲眼看过的 token 才允许从 ops 通道放行；模型自己去 `state/dsh-fileguard-tokens.json` 翻是拿不到的，那个目录对它拦死。你让它把同样的调用原样重发一遍即可，一个参数都不用改。被拦了好几批时，`/guard-gettoken` 会把每一批都列出来、各配一个 token，互不覆盖；哪批被用掉哪批才失效，剩下的照旧留在那儿。

**路径写法**：`C:\`、`C:/`、`\\server\` 和 git-bash 的 `/c/Users/...` 都认。MSYS 写法会先归一成 `c:/Users/...` 再和 token 里记的路径比对，所以同一份文件换个写法重发也能命中——不会退化成一串对不上的 `cmd:` 签名。

**旁路台账**：只记路径不碰内容。`write`/`edit` 从 `file_path`/`filePath`/`path`/`target`/`filename` 取；shell 命令从 `extractPaths()` 取；ops 变更工具从 `targetPathList()` 取。目录不收。窗口默认 8 小时（`tempHours`）；名字像临时文件的条目（`.tmp-*`、`tmp_*`、`_tmp*`、`*.tmp`）不看窗口，只要在台账上就一直免审。

**状态目录保护**：路径匹配三层——绝对路径整串、`dsh-fileguard/state` 片段（挡未归一化的相对路径）、`glob` 的 `pattern`。原生工具、shell 命令、ops 工具走的是同一份路径抽取。

**配置文件保护**（`touchesConfigFile()`）：写入或删除时比较具体配置路径，不再对整个命令做文件名包含匹配。相对路径按 workdir/首条 cd 解析，支持 MSYS、Windows 大小写和 junction；不会扫描文档正文。profile/home 路径来自 `DSH_PROFILE_DIR` / `DSH_HOME`，缺失时不猜测。复杂动态脚本仍是软约束边界。

**配置写入**：通过 `ctx.fiber.entry` 定位自身，并用 `configEditor.edit` 保存；volatile 字段原位更新，所有判断每次调用 `.get()` 读取当前值。保留旧版普通值兼容，不能把“保存完成”当成“重新 apply”。

**前端**：`lib/client.js` 走 ModuleLoader 包装，`require('react')` 外部化（宿主单例，打进 bundle 会双 React 崩 slots），通过 `ctx.slots.inject('settings.section', ...)` 注册 `id: 'dsh-fileguard'` / `order: 45` / `label: '文件守卫'`，读写走 `configForms.get('dsh-fileguard')` 拿到的 scope。

## 许可

MIT，见 [LICENSE](./LICENSE)。

---

# English

A file-guard plugin for **DeepSeek Harness**.

In full-permission mode, it steps in before the model deletes or modifies anything, forcing it to stop and explain in plain language "what this is, what it's used for, and what happens if it's deleted or changed" — then you decide whether to let it through with a token (essentially a key). Scratch files the model produces while working go through a bypass ledger, and as long as the name looks temporary they are exempt regardless of age, so you aren't disturbed.

The concrete problem it solves: once DSH enables `workspace-write`, the thing actually blocking dangerous operations is the system elevation confirmation dialog — but that dialog is all English paths and a string of `$ % #` symbols. One glance isn't enough to tell what will happen when you click, and a moment of haste is all it takes to approve.

And even after full-permission mode is on, this plugin can force the model to first investigate the file contents and hand you a readable, risk-tiered, plain-language explanation — giving the decision back to you. (It costs a bit of extra token budget, but that should be worth it...)

## Runtime environment

| Component | Version | Notes |
|---|---|---|
| DSH desktop (`dsh-desktop`) | `0.3.0-rc.4` | Bundles Node `24.21.0` and Python `3.12.14`; the plugin runs inside this runtime |
| `dsh-ops` | `0.4.4` | `ops_*` tool names and argument shapes were verified against this version |
| This plugin | `0.2.11` | |

After upgrading DSH or dsh-ops, if the `ops_*` tools are renamed or their arguments change, update `OPS_DELETE_TOOLS` / `OPS_WRITE_TOOLS` / `OPS_BATCH_TOOL` against the new `dsh-ops/lib/capabilities/registry.js`. Unknown ops tools whose names contain `remove/write/copy/move/batch` are already covered by the fallback; completely unrelated names are not.

## One by one, in plain terms

### Hard limits in normal mode

| Category | Description |
|---|---|
| **Deleting a drive root** | `C:\` `D:\` `E:\`, the root of a plugged-in USB drive... the root directory of any drive. Deleting it means wiping the whole disk. **Applies to deletion only** — copying files into a drive root or listing it is not blocked. |
| **Deleting inside system directories** | `C:\Windows`, `Program Files`, `ProgramData`, `$Recycle.Bin`, `Recovery`, etc. **Hard-blocked in every tier and every mode, including developer mode.** |
| **Deletion / writing with wildcards** | Things like `Remove-Item *.log`. The affected set can't be checked item by item before it runs. **Read-only operations are unrestricted** — `Get-ChildItem *.txt` works as usual. |
| **Changing the plugin’s own configuration** | Protects exact paths: this plugin’s `dsh-fileguard.patch.yml`, legacy `cordis.patch.yml`, `package.json`, and the active profile/home `cordis.patch.yml`. Writes are blocked; reads pass. Other plugins’ same-named files are unaffected. **Developer mode permits maintenance of these files**, while drive-root deletion and system-directory protection remain. |

For anything that "touches files", native tools, `pwsh` / `bash` commands and the `ops_*` tools registered by the dsh-ops plugin are all treated the same: `ops_remove` hits exactly the same rules as `Remove-Item`, and `ops_read_files` trying to read `state/` is blocked just the same.

### The four tiers

| Tier | Command | Delete | Write / modify | Drive root | System dir · delete | System dir · modify |
|---|---|---|---|---|---|---|
| Read-only allowlist | `/guard-readonly` | Block | Block | Block | Block | Block |
| High interception | `/guard-high` | Block once | Block once | Block | Block | Block |
| Default | `/guard-default` | Block once | Allow | Block | Block | Block once |
| Low guard | `/guard-low` | Allow | Allow | Block | Block | Block once |

- **Block** = no amount of resending gets it through, and the message explicitly says "don't try again".
- **Block once** = the plugin stops it and issues a **one-time token**. The model must get that token from you and resend with it to be allowed. The token covers only the targets blocked this time, and is discarded once used.
- **Allow** = executes directly; the model sees no message.

### What happens after a "block once"

The model receives a prompt and will be asked to:

1. **Explain** — state clearly what it's about to touch, what that's for, and what happens after deletion; if there really is no impact, say plainly "safe to clean up".
2. **Ask you to allow it** — you run `/guard-gettoken` in the input box, get a 16-character token, and type that token to the model.
3. **Resend with the token** — just append a comment to the command: `Remove-Item 'D:\work\old.log' # fg:<the token>`. Comments don't affect execution. The `ops_*` tools have no command line: just resend the exact same call, not a single parameter needs changing.
4. Finish other work in hand first and report together at the end; there's no need to stop and ask one at a time.

**Why the token can be trusted**: the output of slash commands goes only to the log and is not visible in the model's context — what you get from `/guard-gettoken` is something it can neither generate itself nor peek at.

### Temporary files the AI wrote itself: temporary names skip the window

When working, the model produces a pile of one-off things (probe scripts, screenshots, logs, etc.). Asking again just to delete them is mutual torture.

The plugin keeps a bypass ledger recording which paths the model wrote:

- recorded when tools such as `write` / `edit` write a file;
- recorded when commands such as `Set-Content` / `Out-File` / `New-Item` / `Copy-Item` / `Move-Item` run, capturing the paths appearing in the command;
- deleting those paths afterwards is allowed directly under the **low guard / default** tiers.

**Only paths registered in the ledger are recognized** — files you created yourself aren't on it and still need confirmation. That's also why it doesn't touch file contents and only looks at the path and the time recorded in the ledger.

Four limits:

1. **Directories are not exempt**: a freshly cloned repo or a just-unpacked package also gets recorded in the ledger, but a wrong deletion is expensive, so it always goes through confirmation.
2. **Wildcards are not exempt.**
3. **Not in effect under the high-interception / read-only allowlist tiers.**
4. **The window is limited**: 8 hours by default, after which the exemption no longer applies; the ledger holds at most 5000 entries, and the oldest are evicted by time once it overflows.
5. **Temp files ignore the window**: only these four shapes — `.tmp-*`, `tmp_*`, `_tmp*`, `*.tmp` — stay exempt as long as they are in the ledger, no matter how old. Scripts (`.ps1`, `.mjs`, …), logs and source files are not on that list: past the window they need confirmation like anything else.
6. **Only genuine creations count**: if the file already existed before the write (edited, overwritten, produced by `copy`/`move`, or renamed), it is treated as yours — past the window it needs confirmation. Merely being touched by the AI does not make it its own. Ledger entries from older versions are handled the same way after the upgrade, so the first cleanup of old temp files may ask for a token.
7. **Files a command creates count too**: redirect output (`netstat -ano > _net.txt`) and `-RedirectStandardOutput out.log` are recorded the moment the command runs; read-only tools (`read`, `grep`, `glob`) are not recorded at all.

On a side note: `cd` into a directory and delete a bare filename (`cd /d/x && rm -f .tmp-a.mjs`) is recognised too — no need to spell out the full path; comma-separated lists such as `Remove-Item a.tmp, b.tmp` are understood as well.

Adjust the window with `/guard-temp`:

| Command | Effect |
|---|---|
| `/guard-temp` | Cycle: 1 → 4 → 8 → 24 → 72 → off |
| `/guard-temp 12` | Set directly to 12 hours |
| `/guard-temp 0` | Turn this mechanism off |

### The state directory

The plugin keeps what must stay secret in `state/` under the plugin directory:

| File | Contents |
|---|---|
| `dsh-fileguard-tokens.json` | Pending approval tokens and the targets they authorize |
| `dsh-fileguard-ai-created.json` | The bypass ledger |

0.2.11 leaves old state files untouched and starts with fresh approvals and exemptions. New files are recorded only after a successful tool result and a filesystem check. Replaced files require confirmation again.

**Unless developer mode is enabled, any access to this directory is hard-blocked, reads included.** Whatever the tier and whatever the tool, all are refused. The reason: all of this guard's authority lives in these two files; if the model could glance at them, there would be no guard at all.

Tier, window and switches live in the active profile’s plugin configuration. Exact-path self-protection covers this plugin’s new and legacy patch, manifest, and the active profile/home patch. Same-named files in other plugins are editable. Developer mode permits maintenance of the protected files.

**How you change it yourself**: the guard blocks the model, not you. A click in the settings page is the easiest; editing the config file directly or using `/guard-*` commands also works.

### Known boundaries

**This is a soft constraint, not a security boundary.** It cannot stop a model determined to delete something:

- Deletions written differently are invisible: overwriting via `robocopy /MIR`, JS assembled on the fly inside `run_code`, and tricks like `getattr(os,'remove')` that avoid the literal name.
- Deletions inside inline scripts are partly caught: `os.remove` / `shutil.rmtree` / `fs.rmSync` / `[IO.File]::Delete` appearing in `python -c`, `node -e`, `pwsh -Command` or `bash -c` count as deletion; aliases, string concatenation and indirect calls still slip through.
- The `run_code` tool can delete files by assembling JavaScript on the fly, with no command parsing involved, so it is out of scope; `write` / `edit` only check the state directory and config files, and writing anywhere else isn't blocked.
- The ops tools are recognised by "tool name + argument shape". If dsh-ops renames them or changes their arguments, the guard has to be updated — unknown ops tools whose names carry delete/write wording are already caught by the fallback, but names that look nothing like it are not.
- The state directory lock relies on "invisibility" rather than permissions — the model can bypass it by writing the path differently (assembling strings at runtime, building them on the fly inside `node -e`).

What it can do is raise the bar so you have time to hit the brakes; real physical isolation has to come from OS ACLs, or from the somewhat more troublesome `workspace-write`.

## Installation

1. Download or clone this repository, then select its local directory in DSH **Plugins → Add plugin**, or install the published package.
2. The installer reads `dsh.bundle.patch` from `package.json`, finds `./dsh-fileguard.patch.yml` and handles dependencies. No manual renaming, profile edits or extra `- insert:` rows are needed.
3. When upgrading an installed package, follow the manager’s restart result. Updated files do not prove the running process loaded the new code.

### Verification and troubleshooting

Check the File Guard settings section, the manager’s enabled state, and the `apply;` / `commands:` log entries. Verify actual behavior after changing a setting.

With the current Loader, `include:dsh-fileguard` is a normal full entry id; its local patch id is still `dsh-fileguard`. The prefix alone does not mean configuration is unwritable. For `CONFIG-WRITE-FAIL`, check the actual error, duplicate ids and overrides. Only legacy hand-maintained `link:` installs require separate dependency-resolution checks; prefer reinstalling through the manager.

### Let an agent install it

> Install this local plugin directory through the plugin manager, report application/warnings, preserve my existing settings, and state whether a restart is required. Verify the settings entry and /guard-* commands. Do not rewrite the profile manually.

For maintenance, the user runs `/guard-dev on`, then `/guard-dev off` afterwards. Turning the ordinary switch off retains state/config self-protection; use the plugin manager to fully disable or remove the plugin.

## Configuration fields

All can be changed in **Settings → File Guard**, or written into the profile's `cordis.patch.yml`.

| Field | Type | Default | Description |
|---|---|---|---|
| `enabled` | boolean | `true` | Ordinary guard switch. When off, ordinary operations pass; state/config self-protection remains |
| `policy` | string | `"default"` | Guard strength: `low` / `default` / `high` / `readonly` |
| `tempHours` | number | `8` | Ledger exemption window (hours): ordinary files drop out after it, temporary names ignore it. `0` = turn the window off; max 720 |
| `hintResetAt` | number | `0` | Prompt initialization: change to a new timestamp and the "show once" explanation appears again |
| `devMode` | boolean | `false` | Developer mode: allows ordinary deletions/modifications, the `state/` directory, and the plugin's own config files (this may make it easier to ask an agent to customize the plugin for you, but it also becomes very dangerous); only logged. **Drive roots and system directories are still hard-blocked** |
| `protectedDirs` | string[] | see below | Additional protected directories, including everything beneath them |
| `readOnlyMode` | boolean | `false` | Equivalent to `policy: "readonly"`; kept for compatibility with old configs |

The default value of `protectedDirs` is derived from system environment variables and usually contains:

```
C:\Windows  C:\Program Files  C:\Program Files (x86)  C:\ProgramData
C:\Windows.old  C:\$Recycle.Bin  C:\System Volume Information
C:\Recovery  C:\Boot  C:\PerfLogs
```

Drive roots are not in this list — they're determined separately by a regex, and all drive letters are blocked.

## Commands

| Command | Purpose |
|---|---|
| `/guard-low` `/guard-default` `/guard-high` `/guard-readonly` | Switch tiers |
| `/guard-temp [hours]` | Adjust the temporary-file exemption window; without an argument it cycles, `0` turns it off |
| `/guard-gettoken` | Fetch the token for the pending batch; if several are blocked it lists them all at once, one token each, with the creation time (24-hour) and targets (**this is for the user; the model cannot see the output**) |
| `/guard-cleantoken` | Wipe every pending token at once; all of them stop working immediately (use it when you're not sure what that batch was about to approve) |
| `/guard-dev [on\|off]` | Toggle developer mode; without an argument it inverts |

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `DSH_FILEGUARD_LOG` | `%TEMP%\dsh-fileguard.log` | Log path |
| `DSH_FILEGUARD_STATE` | `<plugin dir>\state` | State directory, mainly for testing |

## Technical details

**Interception entry point**: `ctx.tools.guard((exec) => string | undefined)`. Returning a string means deny, and that string is handed to the model as a prompt; returning `undefined` allows it. `exec.name` is the tool name; `exec.arguments` is a frozen parameter snapshot.

**Decision order** (`check()`):

```
devMode=true → allow ordinary operations and self-protected files; still check drive roots / system dirs
state/ or config file → self-protection (config writes blocked; reads allowed)
enabled=false → allow ordinary operations
ops_* mutation tool → allow dryRun; otherwise fall through to the same checks below
non-shell tool → allow (only writing tools such as `write`/`edit` are recorded in the ledger; `read`/`grep` are not)
wildcard detected → hard block
drive root (delete only) → hard block
protectedHit → system directories
  ├ high + system dir → hard block
  └ system dir delete → hard block in every tier
readonly tier → block everything outside the read-only allowlist
low tier → deletion allowed
high tier → both deletion and writing blocked
otherwise → ledger exemption (within the window, or the name looks temporary) → token check → block once and issue a token
```

**token**: 16 characters, with `I O 0 1` removed from the alphabet to avoid transcription errors; stored in `state/dsh-fileguard-tokens.json`; the same batch of targets reuses one token, which is deleted once used. Recognition regex `#\s*fg[:\-]([A-Za-z0-9]{16})\b`; after matching, it is stripped from the command before paths are parsed, so the token isn't treated as a filename.

**Path normalization**: lowercase, backslashes to forward slashes, trailing slash removed; drive roots are matched exactly with `/^[a-z]:\\$/` (never `startsWith('c:\\')`, which would lock the entire drive).

**Commands whose paths can't be extracted** (`git clean -fdx`, `robocopy /MIR`) bind the token to a signature of the command text `cmd:<kind>|<normalized command>`, leaving no "resend and it passes" escape hatch. The same applies to `ops_batch` with an `operationsRef` and no inline `operations` — when it's impossible to see which files are affected, the call is held to that signature.

**The dsh-ops tool set**: `ops_remove`, `ops_write_file`, `ops_edit_file`, `ops_replace`, `ops_copy`, `ops_move` and `ops_batch` (when `action` is `run` / `resume`) are handled with the same authority as shell commands — tiers, drive roots, system directories, `state/` and config files all apply exactly as before; `dryRun: true`, `action=plan` and the read-only ops tools (`ops_stat`, `ops_grep`, `ops_result`, ...) are unaffected. Paths are taken from `path` / `to` / `files[].path` / `pattern` / `glob[]` / `script_path` / `workdir`, and `ops_batch` additionally joins `operations[].path` and `operations[].to` onto `root` as absolute paths. The `ops_` prefix is hardcoded in `dsh-ops/lib/policy.js` and can't be changed; unknown ops tools whose names contain `remove/move/rename/write/edit/replace/copy/truncate/batch` are also treated as mutations, so a plugin upgrade can't quietly open a new back door.

**How ops tools carry a token**: they have no command line, and their argument schemas are closed (`additionalProperties: false`), so `# fg:<token>` cannot be smuggled in. Instead, `/guard-gettoken` marks the token as `seen` at the moment you see it — only a token you have personally laid eyes on may pass through the ops channel; the model can't fetch it from `state/dsh-fileguard-tokens.json`, which is hard-blocked for it. Just have it resend the identical call, without changing a single parameter. When several batches are blocked, `/guard-gettoken` lists every one of them with its own token, none overwriting another; a batch expires only when its own token is used up, and the rest stay put.

**Path styles**: `C:\`, `C:/`, `\\server\` and git-bash's `/c/Users/...` are all recognised. An MSYS path is normalised to `c:/Users/...` before being compared with the paths recorded in the token, so resending the same file in a different notation still matches — it never degrades into a mismatched `cmd:` signature.

**Bypass ledger**: records paths only, never contents. For `write`/`edit` it reads from `file_path`/`filePath`/`path`/`target`/`filename`; for shell commands from `extractPaths()`; for ops mutation tools from `targetPathList()`. Directories are not accepted. The window defaults to 8 hours (`tempHours`); entries whose name looks temporary (`.tmp-*`, `tmp_*`, `_tmp*`, `*.tmp`) ignore the window and stay exempt as long as they are in the ledger.

**State directory protection**: path matching at three levels — the whole absolute path, the `dsh-fileguard/state` segment (catching unnormalized relative paths), and the `glob` `pattern`. Native tools, shell commands and ops tools all go through the same path extraction.

**Config file protection** (`touchesConfigFile()`): mutations compare concrete file paths rather than matching a filename anywhere in the command. Relative paths use workdir/the first cd, with MSYS, Windows case and junction support; document contents are not scanned. Profile/home paths come from `DSH_PROFILE_DIR` / `DSH_HOME` and are not guessed when absent. Dynamic scripts remain a soft-constraint limitation.

**Config writes**: locate the owning `ctx.fiber.entry` and persist with `configEditor.edit`. Volatile fields update in place; every decision reads their current `.get()` value, while older plain values remain supported. Saving does not imply a fresh apply.

**Frontend**: `lib/client.js` is wrapped by ModuleLoader, `require('react')` is externalized (host singleton; bundling it in causes double React and crashes slots), registers `id: 'dsh-fileguard'` / `order: 45` / `label: '文件守卫'` via `ctx.slots.inject('settings.section', ...)`, and reads/writes through the scope obtained from `configForms.get('dsh-fileguard')`.

## License

MIT, see [LICENSE](./LICENSE).

---

# Русский

Плагин-страж файлов для **DeepSeek Harness**.

В режиме полных прав он встаёт на пути модели перед тем, как она что-либо удалит или изменит: модель обязана остановиться и объяснить обычным языком «что это, зачем нужно, что будет, если удалить или изменить». Решение о пропуске принимаете вы с помощью токена (по сути, ключа). Временные файлы, которые модель создаёт по ходу работы, идут через обходной реестр, и пока имя похоже на временное, они не требуют подтверждения независимо от возраста — так что вам не мешают.

Какую конкретную проблему он решает: когда в DSH включён `workspace-write`, по-настоящему опасные операции блокирует системное окно подтверждения повышения прав — но в нём только английские пути и строка символов `$ % #`. С одного взгляда не понять, что произойдёт после нажатия, и одного порыва достаточно, чтобы согласиться.

И даже когда режим полных прав уже включён, этот плагин может заставить модель сначала изучить содержимое файлов и выдать читаемое объяснение на естественном языке, разложенное по уровням риска, — а решение вернуть вам. (Это стоит немного дополнительного бюджета токенов, но оно того стоит...)

## Окружение

| Компонент | Версия | Примечание |
|---|---|---|
| DSH desktop (`dsh-desktop`) | `0.3.0-rc.4` | Внутри Node `24.21.0` и Python `3.12.14`; плагин работает в этой среде |
| `dsh-ops` | `0.4.4` | Имена инструментов `ops_*` и структура аргументов сверены с этой версией |
| Этот плагин | `0.2.11` | |

После обновления DSH или dsh-ops, если инструменты `ops_*` переименованы или изменены их аргументы, обновите `OPS_DELETE_TOOLS` / `OPS_WRITE_TOOLS` / `OPS_BATCH_TOOL` по новому файлу `dsh-ops/lib/capabilities/registry.js`. Неизвестные ops-инструменты с `remove/write/copy/move/batch` в имени уже ловятся запасным правилом; совсем непохожие имена — нет.

## Разбираем по пунктам

### Жёсткие ограничения в обычном режиме

| Категория | Описание |
|---|---|
| **Удаление корня диска** | `C:\` `D:\` `E:\`, корень подключённой флешки... корневой каталог любого диска. Удалить его — значит стереть весь диск. **Срабатывает только при удалении** — копирование файлов в корень диска или просмотр его содержимого не блокируются. |
| **Удаление внутри системных каталогов** | `C:\Windows`, `Program Files`, `ProgramData`, `$Recycle.Bin`, `Recovery` и т. п. **Жёстко блокируется на любом уровне и в любом режиме, включая режим разработчика.** |
| **Удаление / запись с подстановочными знаками** | Вроде `Remove-Item *.log`. Проверить каждую затронутую единицу до выполнения невозможно. **Операции только для чтения не ограничены** — `Get-ChildItem *.txt` работает как обычно. |
| **Изменение собственной конфигурации плагина** | Защищаются точные пути: `dsh-fileguard.patch.yml`, старый `cordis.patch.yml` и `package.json` этого плагина, а также `cordis.patch.yml` текущего profile/home. Блокируется запись, чтение разрешено. Одноимённые файлы других плагинов не затрагиваются. **Режим разработчика разрешает обслуживание этих файлов**, но защита корней дисков и системных каталогов сохраняется. |

В вопросах «трогать файлы» нативные инструменты, команды `pwsh` / `bash` и инструменты `ops_*`, регистрируемые плагином dsh-ops, обрабатываются одинаково: `ops_remove` натыкается на те же правила, что и `Remove-Item`, а `ops_read_files`, пытающийся прочитать `state/`, блокируется так же жёстко.

### Четыре уровня политики

| Уровень | Команда | Удаление | Запись / изменение | Корень диска | Сист. каталог · удаление | Сист. каталог · изменение |
|---|---|---|---|---|---|---|
| Только чтение (белый список) | `/guard-readonly` | Блок | Блок | Блок | Блок | Блок |
| Высокое перехватывание | `/guard-high` | Блок один раз | Блок один раз | Блок | Блок | Блок |
| По умолчанию | `/guard-default` | Блок один раз | Пропуск | Блок | Блок | Блок один раз |
| Низкая защита | `/guard-low` | Пропуск | Пропуск | Блок | Блок | Блок один раз |

- **Блок** = сколько ни отправляй повторно, пропущено не будет; в сообщении прямо сказано «не пытайтесь снова».
- **Блок один раз** = плагин останавливает действие и выдаёт **одноразовый токен**. Модель должна получить токен у вас и повторить вызов с ним. Токен покрывает только те цели, что были заблокированы в этот раз, и уничтожается после использования.
- **Пропуск** = выполняется сразу, модель никаких сообщений не видит.

### Что происходит после «блок один раз»

Модель получает подсказку, и её попросят:

1. **Объяснить** — чётко сказать, что именно она собирается затронуть, зачем это нужно и что будет после удаления; если влияния действительно нет, прямо сказать «можно спокойно чистить».
2. **Попросить у вас разрешение** — вы выполняете `/guard-gettoken` в поле ввода, получаете 16-символьный токен и передаёте эту строку модели.
3. **Повторить с токеном** — достаточно добавить комментарий в конце команды: `Remove-Item 'D:\work\old.log' # fg:<этот токен>`. Комментарий не влияет на выполнение. У инструментов `ops_*` нет командной строки: просто повторите тот же вызов без изменений, ни один параметр менять не нужно.
4. Остальные дела можно сначала доделать и отчитаться обо всём сразу в конце; останавливаться и спрашивать по одному не нужно.

**Почему токену можно доверять**: вывод слэш-команд попадает только в лог и не виден в контексте модели — то, что вы получаете через `/guard-gettoken`, она не может ни сгенерировать сама, ни подсмотреть.

### Временные файлы, созданные самим ИИ: временное имя — окно не важно

В работе модель создаёт кучу одноразовых вещей (скрипты-зонды, скриншоты, логи и т. п.). Спрашивать разрешение на их удаление — просто взаимная мука.

Плагин ведёт обходной реестр, в котором записано, какие пути писала модель:

- запись при записи файла инструментами `write` / `edit`;
- запись при выполнении команд `Set-Content` / `Out-File` / `New-Item` / `Copy-Item` / `Move-Item` — берутся пути, встречающиеся в команде;
- последующее удаление этих путей пропускается напрямую на уровнях **низкая защита / по умолчанию**.

**Распознаются только пути, зарегистрированные в реестре** — файлы, созданные вами самими, в него не попадают и по-прежнему требуют подтверждения. Именно поэтому плагин не трогает содержимое файлов, а смотрит только на путь и время записи в реестре.

Четыре ограничения:

1. **Каталоги не освобождаются**: только что склонированный репозиторий или только что распакованный пакет тоже попадут в реестр, но цена ошибочного удаления велика, поэтому они всегда идут через подтверждение.
2. **Подстановочные знаки не освобождаются.**
3. **Не действует на уровнях высокое перехватывание / только чтение.**
4. **Окно ограничено**: по умолчанию 8 часов, после чего освобождение не действует; в реестре не более 5000 записей, при переполнении самые старые вытесняются по времени.
5. **Временные файлы не подчиняются окну**: только эти четыре формы — `.tmp-*`, `tmp_*`, `_tmp*`, `*.tmp` — освобождаются навсегда, пока есть в реестре. Скрипты (`.ps1`, `.mjs`, …), логи и исходники в список не входят: после окна их подтверждают как всё остальное.
6. **Считается только настоящее создание**: если файл уже существовал до записи (изменён `edit`, перезаписан, получен через `copy`/`move` или переименован), он считается вашим — после окна потребуется подтверждение. Одного касания ИИ недостаточно, чтобы файл стал его собственным. Записи реестра старых версий после обновления трактуются так же, поэтому первая уборка старых временных файлов может потребовать токен.
7. **Файлы, созданные командой, тоже учитываются**: вывод переадресации (`netstat -ano > _net.txt`) и `-RedirectStandardOutput out.log` фиксируются сразу при выполнении команды; инструменты только для чтения (`read`, `grep`, `glob`) не записываются вовсе.

Кстати: удаление голого имени после `cd` (`cd /d/x && rm -f .tmp-a.mjs`) тоже распознаётся — полный путь указывать не нужно; списки через запятую вроде `Remove-Item a.tmp, b.tmp` тоже понимаются.

Окно настраивается командой `/guard-temp`:

| Команда | Действие |
|---|---|
| `/guard-temp` | Циклическое переключение: 1 → 4 → 8 → 24 → 72 → выкл |
| `/guard-temp 12` | Сразу установить 12 часов |
| `/guard-temp 0` | Отключить этот механизм |

### Каталог состояния

Плагин хранит то, что должно оставаться секретным, в `state/` внутри каталога плагина:

| Файл | Содержимое |
|---|---|
| `dsh-fileguard-tokens.json` | Ожидающие токены и цели, которые они разрешают |
| `dsh-fileguard-ai-created.json` | Обходной реестр |

Версия 0.2.11 сохраняет старые файлы, но не переносит разрешения и исключения. Новый файл регистрируется после успешного выполнения и проверки на диске. Замена файла требует нового подтверждения.

**Без режима разработчика любой доступ к этому каталогу жёстко блокируется, включая чтение.** На любом уровне, любым инструментом — всё отклоняется. Причина: вся власть этой защиты заключена в этих двух файлах; если модель сможет хоть раз взглянуть, защиты не останется.

Уровень, окно и переключатели хранятся в конфигурации текущего профиля. Самозащита сравнивает точные пути нового и старого patch, манифеста и patch текущего profile/home. Одноимённые файлы других плагинов редактировать можно. Режим разработчика разрешает обслуживание защищённых файлов.

**Как менять это вам**: защита блокирует модель, а не вас. Проще всего нажать на странице настроек; можно также править файл конфигурации напрямую или пользоваться командами `/guard-*`.

### Известные границы

**Это мягкое ограничение, а не граница безопасности.** Оно не остановит модель, которая во что бы то ни стало решила что-то удалить:

- Удаление, записанное иначе, не видно: перезапись через `robocopy /MIR`, JS, собранный на ходу внутри `run_code`, и трюки вроде `getattr(os,'remove')`, обходящие литерал.
- Удаление внутри встроенных скриптов теперь частично распознаётся: `os.remove` / `shutil.rmtree` / `fs.rmSync` / `[IO.File]::Delete` в `python -c`, `node -e`, `pwsh -Command` или `bash -c` считаются удалением; но алиасы, склейка строк и косвенные вызовы по-прежнему проскакивают.
- Инструмент `run_code` может удалять файлы, собирая JavaScript на ходу, без какого-либо разбора команд, поэтому он вне зоны действия; `write` / `edit` проверяют только каталог состояния и файлы конфигурации, запись в другие места не блокируется.
- Инструменты ops распознаются по «имени инструмента + структуре аргументов». Если dsh-ops переименует их или изменит аргументы, защиту придётся обновить: неизвестные ops-инструменты, в имени которых есть слова об удалении/записи, ловятся запасным правилом, а вот совсем непохожие имена — нет.
- Замок на каталог состояния держится на «невидимости», а не на правах доступа — модель обойдёт его, если запишет путь иначе (склеит строку во время выполнения, соберёт прямо в `node -e`).

Всё, что можно сделать, — поднять планку, чтобы у вас было время затормозить; настоящая физическая изоляция достигается только средствами ACL операционной системы или более хлопотным `workspace-write`.

## Установка

1. Скачайте или клонируйте репозиторий, затем выберите локальный каталог через **Плагины → Добавить плагин** в DSH либо установите опубликованный пакет.
2. Установщик читает `dsh.bundle.patch` из `package.json`, автоматически находит `./dsh-fileguard.patch.yml` и обрабатывает зависимости. Переименовывать файлы, править profile и добавлять строки `- insert:` вручную не нужно.
3. При обновлении установленного пакета выполните перезапуск, если этого требует менеджер. Обновлённые файлы ещё не означают загрузку нового кода процессом.

### Проверка и диагностика

Проверьте раздел настроек плагина, включение в менеджере и строки `apply;` / `commands:` в логе. После изменения параметров проверяйте реальное поведение.

В текущем Loader полный id `include:dsh-fileguard` нормален, локальный patch id остаётся `dsh-fileguard`. Один префикс не доказывает запрет записи. При `CONFIG-WRITE-FAIL` смотрите настоящую ошибку, повторяющиеся id и переопределения. Отдельная проверка разрешения зависимостей нужна только старым ручным установкам через `link:`; предпочтительна переустановка через менеджер.

### Установка с помощью агента

> Установи этот локальный каталог через менеджер плагинов, сообщи application/warnings, сохрани мои настройки и укажи необходимость перезапуска. Проверь раздел настроек и команды /guard-*. Не переписывай profile вручную.

Для обслуживания пользователь выполняет `/guard-dev on`, затем `/guard-dev off`. Отключение обычного переключателя сохраняет самозащиту состояния и конфигурации; полностью отключайте или удаляйте плагин через менеджер.

## Параметры конфигурации

Всё можно менять в **Настройки → Файловый страж**, а также прописать в `cordis.patch.yml` профиля.

| Поле | Тип | По умолчанию | Описание |
|---|---|---|---|
| `enabled` | boolean | `true` | Переключатель обычной защиты. При отключении обычные операции разрешены; самозащита состояния и конфигурации сохраняется |
| `policy` | string | `"default"` | Сила защиты: `low` / `default` / `high` / `readonly` |
| `tempHours` | number | `8` | Окно освобождения по реестру (часы): обычные файлы после него уже не освобождаются, а временные имена его не смотрят. `0` = выключить окно, максимум 720 |
| `hintResetAt` | number | `0` | Инициализация подсказки: после смены на новую метку времени пояснение «показывается один раз» появится снова |
| `devMode` | boolean | `false` | Режим разработчика: пропускает обычные удаления/изменения, каталог `state/` и собственные файлы конфигурации плагина (так, возможно, удобнее попросить агента доработать плагин под вас, но это и становится очень опасно); только пишется в лог. **Корни дисков и системные каталоги по-прежнему жёстко блокируются** |
| `protectedDirs` | string[] | см. ниже | Дополнительно защищённые каталоги вместе со всем их содержимым |
| `readOnlyMode` | boolean | `false` | Эквивалент `policy: "readonly"`; сохранён для совместимости со старыми конфигурациями |

Значение по умолчанию для `protectedDirs` выводится из системных переменных окружения и обычно содержит:

```
C:\Windows  C:\Program Files  C:\Program Files (x86)  C:\ProgramData
C:\Windows.old  C:\$Recycle.Bin  C:\System Volume Information
C:\Recovery  C:\Boot  C:\PerfLogs
```

Корни дисков в этот список не входят — они определяются отдельно регулярным выражением, и блокируются все буквы дисков.

## Команды

| Команда | Назначение |
|---|---|
| `/guard-low` `/guard-default` `/guard-high` `/guard-readonly` | Переключение уровня |
| `/guard-temp [часы]` | Настроить окно освобождения временных файлов; без аргумента — циклическое переключение, `0` отключает |
| `/guard-gettoken` | Получить токен ожидающей партии; если заблокировано несколько, все они перечисляются сразу, по токену на каждую, с временем создания (24-часовой формат) и целями (**это для пользователя; модель вывода не видит**) |
| `/guard-cleantoken` | Одним разом стереть все ожидающие токены — все сразу перестают работать (когда непонятно, что именно собиралась разрешить та партия) |
| `/guard-dev [on\|off]` | Переключить режим разработчика; без аргумента — инвертировать |

## Переменные окружения

| Переменная | По умолчанию | Описание |
|---|---|---|
| `DSH_FILEGUARD_LOG` | `%TEMP%\dsh-fileguard.log` | Путь к логу |
| `DSH_FILEGUARD_STATE` | `<plugin dir>\state` | Каталог состояния, в основном для тестов |

## Технические детали

**Точка перехвата**: `ctx.tools.guard((exec) => string | undefined)`. Возврат строки означает отказ, и эта строка передаётся модели как подсказка; возврат `undefined` — пропуск. `exec.name` — имя инструмента, `exec.arguments` — замороженный снимок параметров.

**Порядок принятия решения** (`check()`):

```
devMode=true → пропустить обычные операции и самозащищённые файлы; проверить корни / системные каталоги
state/ или конфигурация → самозащита (конфигурация: блок записи, чтение разрешено)
enabled=false → пропустить обычные операции
ops_* изменяющий инструмент → пропустить dryRun; иначе перейти к тем же проверкам ниже
не-shell инструмент → пропустить (в реестр попадают только пишущие инструменты вроде `write`/`edit`; `read`/`grep` — нет)
обнаружен подстановочный знак → жёсткая блокировка
корень диска (только удаление) → жёсткая блокировка
protectedHit → системные каталоги
  ├ high + системный каталог → жёсткая блокировка
  └ удаление в системном каталоге → жёсткая блокировка на любом уровне
уровень readonly → всё вне белого списка только для чтения блокируется
уровень low → удаление пропускается
уровень high → блокируются и удаление, и запись
иначе → освобождение по реестру (в окне или имя похоже на временное) → проверка токена → блок один раз и выдача токена
```

**token**: 16 символов, из алфавита убраны `I O 0 1` во избежание ошибок при переписывании; хранится в `state/dsh-fileguard-tokens.json`; для одной партии целей переиспользуется один токен, после использования удаляется. Регулярное выражение распознавания `#\s*fg[:\-]([A-Za-z0-9]{16})\b`; после совпадения токен вырезается из команды перед разбором путей, чтобы его не приняли за имя файла.

**Нормализация путей**: всё в нижний регистр, обратные слэши в прямые, завершающий слэш убирается; корни дисков определяются точным совпадением с `/^[a-z]:\\$/` (нельзя `startsWith('c:\\')` — это заблокирует весь диск).

**Команды, у которых пути не извлекаются** (`git clean -fdx`, `robocopy /MIR`), привязывают токен к подписи текста команды `cmd:<kind>|<нормализованная команда>`, не оставляя лазейки «повторил — и прошло». То же самое относится к `ops_batch` с `operationsRef` и без встроенного `operations` — когда невозможно увидеть, какие файлы затрагиваются, вызов привязывается к этой подписи.

**Запись путей** в этом контексте: `C:\`, `C:/`, `\\server\` и git-bash-стиль `/c/Users/...` — всё распознаётся. MSYS-путь нормализуется в `c:/Users/...` перед сравнением — иначе путь в git-bash-записи никогда не совпал бы с путём в стиле `C:` из токена.

**Набор инструментов dsh-ops**: `ops_remove`, `ops_write_file`, `ops_edit_file`, `ops_replace`, `ops_copy`, `ops_move` и `ops_batch` (когда `action` равен `run` / `resume`) обрабатываются с теми же полномочиями, что и shell-команды — уровни, корни дисков, системные каталоги, `state/` и файлы конфигурации действуют ровно так же; `dryRun: true`, `action=plan` и инструменты ops только для чтения (`ops_stat`, `ops_grep`, `ops_result`, ...) не затрагиваются. Пути берутся из `path` / `to` / `files[].path` / `pattern` / `glob[]` / `script_path` / `workdir`, а `ops_batch` дополнительно склеивает `operations[].path` и `operations[].to` с `root` в абсолютные пути. Префикс `ops_` жёстко зашит в `dsh-ops/lib/policy.js` и не меняется; неизвестные ops-инструменты, в имени которых есть `remove/move/rename/write/edit/replace/copy/truncate/batch`, тоже считаются изменяющими, так что обновление плагина не откроет тихо новую лазейку.

**Как инструменты ops несут токен**: у них нет командной строки, а схемы аргументов закрыты (`additionalProperties: false`), поэтому `# fg:<token>` туда не подложить. Вместо этого `/guard-gettoken` помечает токен как `seen` в тот момент, когда вы его увидели — через канал ops может пройти только токен, который вы лично видели; модель не достанет его из `state/dsh-fileguard-tokens.json`, который для неё жёстко заблокирован. Просто попросите её повторить тот же вызов, не меняя ни одного параметра. Если заблокировано несколько партий, `/guard-gettoken` перечислит каждую со своим токеном, не перекрывая друг друга; партия исчезает только когда израсходован её токен, остальные остаются на месте.

**Запись путей**: `C:\`, `C:/`, `\\server\` и git-bash-стиль `/c/Users/...` — всё распознаётся. MSYS-путь сначала нормализуется в `c:/Users/...` и только потом сравнивается с путями в токене, поэтому тот же файл, переотправленный в другой записи, всё равно совпадёт — и не выродится в несовпадающую подпись `cmd:`.

**Обходной реестр**: пишет только пути, не касается содержимого. Для `write`/`edit` берётся из `file_path`/`filePath`/`path`/`target`/`filename`; для shell-команд — из `extractPaths()`; для изменяющих инструментов ops — из `targetPathList()`. Каталоги не принимаются. Окно по умолчанию 8 часов (`tempHours`); записи, чьё имя похоже на временное (`.tmp-*`, `tmp_*`, `_tmp*`, `*.tmp`), окно не смотрят и остаются освобождёнными, пока есть в реестре.

**Защита каталога состояния**: сопоставление путей в три слоя — весь абсолютный путь, фрагмент `dsh-fileguard/state` (ловит ненормализованные относительные пути) и `pattern` у `glob`. Нативные инструменты, shell-команды и инструменты ops проходят через одно и то же извлечение путей.

**Защита файлов конфигурации** (`touchesConfigFile()`): изменение проверяется по точным путям, а не по наличию имени в команде. Относительные пути используют workdir/первый cd; поддержаны MSYS, регистр Windows и junction. Текст документов не сканируется. Profile/home берутся из `DSH_PROFILE_DIR` / `DSH_HOME`; без них пути не угадываются. Динамические скрипты остаются ограничением мягкой защиты.

**Запись конфигурации**: собственная запись определяется через `ctx.fiber.entry`, сохранение — через `configEditor.edit`. Поля volatile обновляются на месте; при каждой проверке читается актуальное значение `.get()`, старые обычные значения тоже поддерживаются. Сохранение не означает повторный apply.

**Фронтенд**: `lib/client.js` обёрнут через ModuleLoader, `require('react')` вынесен наружу (синглтон хоста; включение в bundle даёт двойной React и ломает slots), регистрирует `id: 'dsh-fileguard'` / `order: 45` / `label: '文件守卫'` через `ctx.slots.inject('settings.section', ...)`, чтение и запись идут через scope, полученный из `configForms.get('dsh-fileguard')`.

## Лицензия

MIT, см. [LICENSE](./LICENSE).

---

# 日本語

**DeepSeek Harness** 用のファイルガードプラグインです。

全権モードでは、モデルが何かを削除・変更する前に一度止めさせ、「これは何か、何に使うのか、削除・変更するとどうなるか」を自然言語で説明させます。そのうえで、あなたがトークン（鍵のようなもの）を使って許可するかどうかを決めます。モデルが作業中に作った一時ファイルはバイパス台帳を通り、名前が一時ファイルらしければ時間枠に関係なく審査免除なので、あなたを煩わせません。

これが解決する具体的な問題：DSH で `workspace-write` を有効にすると、危険な操作を実際に止めているのはシステムの権限昇格確認ダイアログです。しかしそのダイアログは英語のパスと `$ % #` の記号ばかりで、一目見ただけではクリックしたら何が起きるか判断できず、手が滑ればそのまま同意してしまいます。

そして全権モードを有効にした後でも、このプラグインはモデルにファイル内容を先に調べさせ、理解できるリスク階層付きの自然言語の説明を出させ、決定権をあなたに返します。（少し余分なトークンを使いますが、それだけの価値はあるはずです…）

## 実行環境

| コンポーネント | バージョン | 補足 |
|---|---|---|
| DSH デスクトップ版（`dsh-desktop`） | `0.3.0-rc.4` | Node `24.21.0`・Python `3.12.14` を内蔵。プラグインはこのランタイム上で動作します |
| `dsh-ops` | `0.4.4` | `ops_*` のツール名と引数構造はこのバージョンで確認済み |
| このプラグイン | `0.2.11` | |

DSH や dsh-ops を更新して `ops_*` の名前や引数が変わった場合は、新しい `dsh-ops/lib/capabilities/registry.js` に合わせて `OPS_DELETE_TOOLS` / `OPS_WRITE_TOOLS` / `OPS_BATCH_TOOL` を更新してください。名前に `remove/write/copy/move/batch` を含む未知の ops ツールは予備ルールで拾えますが、まったく似ていない名前は拾えません。

## 一つずつ説明します

### 通常モードのハード制限

| カテゴリ | 説明 |
|---|---|
| **ドライブのルート削除** | `C:\` `D:\` `E:\`、接続した USB メモリのルート……あらゆるドライブのルートディレクトリ。削除はディスク全体の消去に等しい。**削除のときだけ適用** — ルートへのファイルコピーや一覧表示はブロックしません。 |
| **システムディレクトリ内の削除** | `C:\Windows`、`Program Files`、`ProgramData`、`$Recycle.Bin`、`Recovery` など。**すべてのレベル、あらゆるモード（開発者モードを含む）で完全ブロック。** |
| **ワイルドカードを含む削除 / 書き込み** | `Remove-Item *.log` のようなもの。対象範囲を実行前に一つずつ確認できません。**読み取り専用の操作は制限されません** — `Get-ChildItem *.txt` は通常どおり。 |
| **プラグイン自身の設定変更** | このプラグインの `dsh-fileguard.patch.yml`、旧名 `cordis.patch.yml`、`package.json` と、現在の profile/home の `cordis.patch.yml` を具体的なパスで保護します。書き込みのみ制限し、読み取りは許可。他のプラグインの同名ファイルは対象外です。**開発者モードではこれらを編集可能**ですが、ルート削除とシステムディレクトリの保護は維持します。 |

「ファイルに触る」ことに関しては、ネイティブツール、`pwsh` / `bash` コマンド、そして dsh-ops プラグインが登録する `ops_*` ツールをすべて同じに扱います。`ops_remove` は `Remove-Item` とまったく同じルールに当たり、`ops_read_files` が `state/` を読もうとしても同じように完全ブロックされます。

### 4つのレベル

| レベル | コマンド | 削除 | 書き込み / 変更 | ドライブのルート | システムディレクトリ · 削除 | システムディレクトリ · 変更 |
|---|---|---|---|---|---|---|
| 読み取り専用ホワイトリスト | `/guard-readonly` | 完全ブロック | 完全ブロック | 完全ブロック | 完全ブロック | 完全ブロック |
| 高インターセプト | `/guard-high` | 一度だけブロック | 一度だけブロック | 完全ブロック | 完全ブロック | 完全ブロック |
| デフォルト | `/guard-default` | 一度だけブロック | 通過 | 完全ブロック | 完全ブロック | 一度だけブロック |
| 低ガード | `/guard-low` | 通過 | 通過 | 完全ブロック | 完全ブロック | 一度だけブロック |

- **完全ブロック** = 何度送り直しても通りません。メッセージには「再試行しないでください」と明記されます。
- **一度だけブロック** = プラグインが止め、**ワンタイムトークン**を発行します。モデルはあなたからトークンを受け取り、それを付けて再送しないと実行できません。トークンは今回ブロックされた対象だけをカバーし、使えば失効します。
- **通過** = そのまま実行され、モデルには何も表示されません。

### 「一度だけブロック」の後に何が起きるか

モデルにはプロンプトが渡され、次のことが求められます：

1. **説明** — 何を触ろうとしているのか、何のためか、削除したらどうなるかを明確に伝える。本当に影響がないなら「そのまま削除して問題ありません」と正直に言う。
2. **許可を求める** — あなたが入力欄で `/guard-gettoken` を実行し、16 文字のトークンを取得して、その文字列をモデルに渡します。
3. **トークンを付けて再送** — コマンドの末尾にコメントを足すだけ：`Remove-Item 'D:\work\old.log' # fg:<そのトークン>`。コメントは実行に影響しません。`ops_*` 系にはコマンドラインがないので、同じ呼び出しをそのまま再送するだけです。パラメータを一つも変える必要はありません。
4. 他に手元の作業があれば先に片付け、最後にまとめて報告してよい。一件ずつ止まって聞く必要はありません。

**トークンが信頼できる理由**：スラッシュコマンドの出力はログにだけ残り、モデルのコンテキストには見えません — `/guard-gettoken` で得たものは、モデルが自分で生成することも盗み見ることもできないのです。

### AI 自身が書いた一時ファイル：一時ファイル名なら時間枠を見ない

モデルが作業すると、使い捨てのもの（調査スクリプト、スクリーンショット、ログなど）が山ほどできます。その削除までいちいち確認するのはお互い苦痛です。

プラグインはバイパス台帳を保持し、モデルが書き込んだパスを記録します：

- `write` / `edit` などのツールがファイルを書いたときに記録；
- `Set-Content` / `Out-File` / `New-Item` / `Copy-Item` / `Move-Item` などのコマンド実行時に、コマンド内に現れるパスを記録；
- その後これらのパスを削除するとき、**低ガード / デフォルト** レベルでは直接通過。

**台帳に登録されたパスだけを認識します** — あなた自身が作成したファイルは台帳にないため、従来どおり確認が必要です。だからこそファイルの中身には触れず、パスと台帳の記録時刻だけを見ます。

4つの制限：

1. **ディレクトリは免除しません**：クローンしたばかりのリポジトリや展開したばかりのパッケージも台帳に入りますが、誤削除の代償が大きいため、必ず確認を通します。
2. **ワイルドカードは免除しません。**
3. **高インターセプト / 読み取り専用ホワイトリストのレベルでは効きません。**
4. **時間枠は有限**：既定 8 時間、過ぎると免除されません；台帳は最大 5000 件、超えたら古いものから時間順に追い出されます。
5. **一時ファイルは時間枠を見ません**：この四つの形——`.tmp-*`、`tmp_*`、`_tmp*`、`*.tmp`——だけが、台帳に載っていればどれだけ古くても免除されます。スクリプト（`.ps1`、`.mjs` など）・ログ・ソースは対象外で、時間枠を過ぎれば普通に確認が入ります。
6. **「本当に新規作成した」場合だけ**：書き込み前にファイルが存在していた（`edit` で改変、上書き、`copy`/`move` の産物、リネーム）ならユーザーのファイル扱いで、時間枠を過ぎれば確認が入ります。AI が一度触っただけで自分のものにはなりません。旧バージョンの台帳記録も更新後は同じ扱いになるため、古い一時ファイルの初回整理で一度 token を求められることがあります。
7. **コマンドが作ったファイルも対象**：`netstat -ano > _net.txt` や `Start-Process -RedirectStandardOutput out.log` のようなリダイレクト先は、コマンド実行と同時に台帳へ記録されます。`read`・`grep`・`glob` などの読み取り専用ツールは記録しません。

ちなみに：`cd` してから裸のファイル名を消す書き方（`cd /d/x && rm -f .tmp-a.mjs`）も認識します。フルパスを書く必要はありません。`Remove-Item a.tmp, b.tmp` のようなカンマ区切りの列挙も同様です。

時間枠は `/guard-temp` で調整します：

| コマンド | 効果 |
|---|---|
| `/guard-temp` | 循環切替：1 → 4 → 8 → 24 → 72 → オフ |
| `/guard-temp 12` | 直接 12 時間に設定 |
| `/guard-temp 0` | この仕組みをオフにする |

### 状態ディレクトリ

プラグインは秘匿すべきものを、プラグインのディレクトリ下の `state/` に置きます：

| ファイル | 内容 |
|---|---|
| `dsh-fileguard-tokens.json` | 承認待ちのトークンと、それが許可する対象 |
| `dsh-fileguard-ai-created.json` | バイパス台帳 |

0.2.11 では旧ファイルを残し、承認と免除は引き継ぎません。ツールが成功し、新規ファイルの存在を確認してから記録します。ファイルが置き換わると再確認が必要です。

**開発者モード以外では、このディレクトリへのあらゆるアクセスを読み取りも含めてブロックします。** どのレベルでも、どのツールでもすべて拒否されます。理由：このガードの権威はすべてこの2つのファイルにあり、モデルが一度でも見ればガードは意味を失うからです。

レベル・時間枠・スイッチは現在の profile のプラグイン設定に保存します。自己保護は新旧 patch、マニフェスト、現在の profile/home patch の具体的なパスを比較します。他のプラグインの同名ファイルは編集可能です。開発者モードでは保護対象のファイルも保守できます。

**あなた自身が変更する方法**：ガードが止めるのはモデルであって、あなたではありません。設定ページでクリックするのが一番簡単です。設定ファイルを直接編集するか、`/guard-*` コマンドを使ってもかまいません。

### 既知の限界

**これはソフトな制約であり、セキュリティ境界ではありません。** 何としても削除しようとするモデルは止められません：

- 別の書き方の削除は見えません：`robocopy /MIR` による上書き、`run_code` 内でその場で組み立てた JS、`getattr(os,'remove')` のようなリテラルを避ける書き方。
- インラインスクリプト内の削除は一部だけ認識します：`python -c`、`node -e`、`pwsh -Command`、`bash -c` の中に `os.remove` / `shutil.rmtree` / `fs.rmSync` / `[IO.File]::Delete` があれば削除として扱いますが、エイリアス・文字列連結・間接呼び出しはすり抜けます。
- `run_code` はその場で JavaScript を組み立ててファイルを削除でき、コマンド解析を一切通らないため管轄外です。`write` / `edit` は状態ディレクトリと設定ファイルだけを確認し、それ以外の場所への書き込みはブロックしません。
- ops ツールは「ツール名 + 引数の構造」で識別しています。dsh-ops が名前や引数を変えたらガード側も更新が必要です。削除・書き込みを思わせる語を含む未知の ops ツールは予備ルールで拾いますが、まったく似ていない名前に変わると拾えません。
- 状態ディレクトリのロックは権限ではなく「見えないこと」に頼っています — モデルがパスを書かない形（実行時に文字列を組み立てる、`node -e` の中でその場で組む）に変えれば回避できます。

できるのはハードルを上げて、あなたがブレーキを踏む時間を作ることです。本当の物理的隔離は OS の ACL か、やや面倒な `workspace-write` に頼るしかありません。

## インストール

1. リポジトリをダウンロードまたはクローンし、DSH の**プラグイン → プラグインを追加**でローカルディレクトリを選択するか、公開パッケージをインストールします。
2. インストーラーは `package.json` の `dsh.bundle.patch` から `./dsh-fileguard.patch.yml` を自動的に見つけ、依存関係を処理します。手動のファイル名変更、profile 編集、`- insert:` の追記は不要です。
3. インストール済みパッケージを更新した場合、管理画面の結果に従って DSH を再起動します。ファイルの更新と実行中プロセスへの反映は別々に確認します。

### 確認とトラブル対応

設定項目、管理画面の有効状態、ログの `apply;` / `commands:` を確認します。設定変更後は実際の動作も検証してください。

現在の Loader では完全 id の `include:dsh-fileguard` は正常で、ローカル patch id は `dsh-fileguard` のままです。接頭辞だけで書き込み不可とは判断できません。`CONFIG-WRITE-FAIL` が出たら実際のエラー、id 重複、設定の上書きを調べます。依存関係を別途確認する必要があるのは古い手動 `link:` インストールの場合です。管理画面からの再インストールを推奨します。

### エージェントに依頼する場合

> このローカルディレクトリをプラグイン管理ツールでインストールし、application/warnings を報告してください。既存設定を保持し、再起動の要否を明示し、設定項目と /guard-* コマンドを確認してください。profile は手動で書き換えないでください。

保守時はユーザーが `/guard-dev on`、終了後に `/guard-dev off` を実行します。通常スイッチをオフにしても状態・設定の自己保護は残ります。完全に無効化または削除する場合はプラグイン管理画面を使います。

## 設定項目

すべて**設定ページ → ファイルガード**で変更できます。profile の `cordis.patch.yml` に書くこともできます。

| フィールド | 型 | 既定値 | 説明 |
|---|---|---|---|
| `enabled` | boolean | `true` | 通常ガードのスイッチ。オフでも状態・設定ファイルの自己保護は維持します |
| `policy` | string | `"default"` | ガードの強さ：`low` / `default` / `high` / `readonly` |
| `tempHours` | number | `8` | 台帳による審査免除の時間枠（時間）：通常ファイルはこれを過ぎると免除されず、一時ファイル名はこれを見ません。`0` = 時間枠をオフ、上限 720 |
| `hintResetAt` | number | `0` | プロンプトの初期化：新しいタイムスタンプに変えると、「一度だけ表示」の説明が再び現れる |
| `devMode` | boolean | `false` | 開発者モード：通常の削除・変更、`state/` ディレクトリ、プラグイン自身の設定ファイルを通過させる（こうすればエージェントに頼んでこのプラグインをカスタマイズしてもらいやすくなるかもしれませんが、とても危険にもなります）。ログのみ記録。**ドライブのルートとシステムディレクトリは依然として完全ブロック** |
| `protectedDirs` | string[] | 下記参照 | 追加で保護するディレクトリ。その下のすべてを含む |
| `readOnlyMode` | boolean | `false` | `policy: "readonly"` と同等。古い設定との互換のため残存 |

`protectedDirs` の既定値はシステム環境変数から導出され、通常は次を含みます：

```
C:\Windows  C:\Program Files  C:\Program Files (x86)  C:\ProgramData
C:\Windows.old  C:\$Recycle.Bin  C:\System Volume Information
C:\Recovery  C:\Boot  C:\PerfLogs
```

ドライブのルートはこの一覧には含まれません — 正規表現で別途判定し、すべてのドライブレターをブロックします。

## コマンド

| コマンド | 役割 |
|---|---|
| `/guard-low` `/guard-default` `/guard-high` `/guard-readonly` | レベルの切り替え |
| `/guard-temp [時間]` | 一時ファイルの審査免除時間枠を調整；引数なしで循環切替、`0` でオフ |
| `/guard-gettoken` | 承認待ちバッチのトークンを取り出す。複数ブロックされていれば一度にすべて列挙され、それぞれに 1 つのトークンが付く。作成時刻（24 時間制）と対象も表示（**これはあなた用。モデルは出力を見られません**） |
| `/guard-cleantoken` | 承認待ちのトークンをすべて一度に消す。すべて即座に無効になります（そのバッチが何を許可しようとしていたか分からないときに） |
| `/guard-dev [on\|off]` | 開発者モードの切り替え；引数なしで反転 |

## 環境変数

| 変数 | 既定値 | 説明 |
|---|---|---|
| `DSH_FILEGUARD_LOG` | `%TEMP%\dsh-fileguard.log` | ログのパス |
| `DSH_FILEGUARD_STATE` | `<plugin dir>\state` | 状態ディレクトリ。主にテスト用 |

## 技術的な詳細

**インターセプトの入口**：`ctx.tools.guard((exec) => string | undefined)`。文字列を返すと拒否し、その文字列をプロンプトとしてモデルに渡します。`undefined` を返すと通過。`exec.name` はツール名、`exec.arguments` は凍結されたパラメータのスナップショットです。

**判定順序**（`check()`）：

```
devMode=true → 通常操作と自己保護ファイルを許可。ただしルート / システムディレクトリを確認
state/ または設定ファイル → 自己保護（設定は書き込みのみ制限）
enabled=false → 通常操作を許可
ops_* の変更系ツール → dryRun なら通過、それ以外は下の同じ判定へ
shell 以外のツール → 通過（台帳に記録するのは `write`/`edit` など書き込むツールだけ。`read`/`grep` は記録しない）
ワイルドカード検出 → 完全ブロック
ドライブのルート（削除時のみ） → 完全ブロック
protectedHit → システムディレクトリ
  ├ high + システムディレクトリ → 完全ブロック
  └ システムディレクトリの削除 → すべてのレベルで完全ブロック
readonly レベル → 読み取り専用ホワイトリスト以外はすべてブロック
low レベル → 削除を通過
high レベル → 削除も書き込みもブロック
それ以外 → 台帳による免除（時間枠内、または一時ファイルらしい名前）→ トークン検証 → 一度だけブロックしてトークン発行
```

**token**：16 文字。書き写し間違いを避けるためアルファベットから `I O 0 1` を除外。`state/dsh-fileguard-tokens.json` に保存し、同じ対象バッチでは同じトークンを再利用、使えば削除。認識用正規表現 `#\s*fg[:\-]([A-Za-z0-9]{16})\b`。マッチ後、パス解析の前にコマンドから取り除き、トークンがファイル名として扱われないようにします。

**パスの正規化**：すべて小文字化、バックスラッシュをスラッシュへ、末尾スラッシュを削除。ドライブのルートは `/^[a-z]:\\$/` で厳密に判定（`startsWith('c:\\')` は不可 — ディスク全体をロックしてしまう）。

**パスを抽出できないコマンド**（`git clean -fdx`、`robocopy /MIR`）は、コマンド原文の署名 `cmd:<kind>|<正規化コマンド>` にトークンを結びつけ、「再送すれば通る」という抜け道を残しません。`ops_batch` が `operationsRef` を使い、インラインの `operations` を持たない場合も同じです — どのファイルが対象か見えないときは、この署名に縛ります。

**パスの書き方**：`C:\`、`C:/`、`\\server\`、git-bash の `/c/Users/...` をすべて認識します。MSYS 形式のパスは照合前に `c:/Users/...` へ正規化されます — そうしないと git-bash 形式のパスが、トークンに記録された `C:` 形式のパスと永久に一致しません。

**dsh-ops ツール群**：`ops_remove`、`ops_write_file`、`ops_edit_file`、`ops_replace`、`ops_copy`、`ops_move`、および `ops_batch`（`action` が `run` / `resume` のとき）は shell コマンドと同じ権限で扱います — レベル、ドライブのルート、システムディレクトリ、`state/`、設定ファイルがこれまでどおり効きます。`dryRun: true`、`action=plan`、読み取り専用の ops ツール（`ops_stat`、`ops_grep`、`ops_result` など）は影響を受けません。パスは `path` / `to` / `files[].path` / `pattern` / `glob[]` / `script_path` / `workdir` から取り、`ops_batch` はさらに `operations[].path` と `operations[].to` を `root` に結合して絶対パスにします。`ops_` の接頭辞は `dsh-ops/lib/policy.js` にハードコードされていて変更できません。名前に `remove/move/rename/write/edit/replace/copy/truncate/batch` を含む未知の ops ツールも変更系として扱うので、プラグインの更新で静かに新しい抜け道が開くことはありません。

**ops ツールがトークンをどう受け取るか**：コマンドラインがなく、引数のスキーマも閉じている（`additionalProperties: false`）ため、`# fg:<token>` を紛れ込ませることはできません。代わりに `/guard-gettoken` が、あなたがトークンを見たその瞬間に `seen` の印を付けます — ops の経路を通れるのは、あなた自身が目にしたトークンだけです。モデルが `state/dsh-fileguard-tokens.json` から取り出すことはできません（そのディレクトリはモデルに対して完全ブロックです）。同じ呼び出しをパラメータ一つ変えずに再送させるだけで済みます。複数のバッチがブロックされている場合、`/guard-gettoken` はそれぞれに専用のトークンを付けて全部列挙し、互いに上書きしません。使われたバッチだけが失効し、残りはそのまま残ります。

**パスの書き方**：`C:\`、`C:/`、`\\server\`、そして git-bash の `/c/Users/...` をすべて認識します。MSYS 形式はまず `c:/Users/...` に正規化してからトークン内のパスと照合するので、同じファイルを別の書き方で再送しても一致します — 食い違う `cmd:` 署名に退化することはありません。

**バイパス台帳**：パスのみ記録し、中身には触れません。`write`/`edit` は `file_path`/`filePath`/`path`/`target`/`filename` から取得；shell コマンドは `extractPaths()` から取得；ops の変更系ツールは `targetPathList()` から取得。ディレクトリは受け付けません。時間枠は既定で 8 時間（`tempHours`）。名前が一時ファイルらしいもの（`.tmp-*`、`tmp_*`、`_tmp*`、`*.tmp`）は時間枠を見ず、台帳に載っていれば免除が続きます。

**状態ディレクトリの保護**：パス照合は三層 — 絶対パス全体、`dsh-fileguard/state` の断片（正規化されていない相対パスを捕捉）、`glob` の `pattern`。ネイティブツール、shell コマンド、ops ツールは同じパス抽出を通ります。

**設定ファイルの保護**（`touchesConfigFile()`）：変更対象の具体的なパスを比較し、コマンド全体のファイル名包含判定を廃止しました。相対パスは workdir/最初の cd を使い、MSYS、Windows の大文字小文字、junction に対応。文書本文は走査しません。Profile/home は `DSH_PROFILE_DIR` / `DSH_HOME` から取得し、未指定時は推測しません。動的スクリプトはソフト制約の限界です。

**設定の書き込み**：`ctx.fiber.entry` で自身の項目を指定し、`configEditor.edit` で保存します。volatile はその場で更新され、各判定で `.get()` の現在値を読みます。旧版の通常値にも対応し、保存と apply の再実行を混同しません。

**フロントエンド**：`lib/client.js` は ModuleLoader でラップされ、`require('react')` は外部化（ホストのシングルトン。bundle に含めると二重 React になり slots が落ちる）。`ctx.slots.inject('settings.section', ...)` で `id: 'dsh-fileguard'` / `order: 45` / `label: '文件守卫'` を登録し、読み書きは `configForms.get('dsh-fileguard')` で得た scope を通します。

## ライセンス

MIT。[LICENSE](./LICENSE) を参照。

# Agent with ChatGPT

**ChatGPT 订阅额度大量闲置，编码 Agent 的 Token 却在告急。**

你已经为 ChatGPT Plus 或 Pro 付了费，网页版额度大多用不完；而编码 Agent（Codex）却在消耗紧张的 Token 做规划、推理和代码审查。

**Agent with ChatGPT 把"思考"交给网页版 ChatGPT，Codex 只负责执行。**

- **一段提示词完成安装。** 把一小段话贴给 Agent，安装和配置它自己搞定。
- **为 Codex 而做，也可外接 Claude Code。** 同一套安装同时服务两种 Agent。
- **无需 API Key。** 使用你的 ChatGPT 网页订阅，受 ChatGPT 正常使用额度限制。
- **一次配置，所有项目共用。** 不必为每个仓库新建连接器。
- **独立审查。** ChatGPT 通过 MCP 连接器读取工作区和真实 Git Diff，再检查 Agent 的成果。
- **更新省心。** Skill 会自己检查新版本，也可以用一段短提示词随时更新。

[English](README.md) · [故障排查](docs/troubleshooting.md) · [安全说明](docs/security.md)

## 安装：贴一段话就行

把下面这段贴给 **Codex**（或 Claude Code）。两者通用：Agent 会在第 1 步自行判断自己是谁。

不需要懂 Git、Node.js、MCP 或 OAuth，技术步骤都由 Agent 完成。

```text
请在这台机器上安装 "Agent with ChatGPT"。所有步骤都由你亲自完成，按顺序执行，不得跳过。

1. 先判断你自己是谁。如果你是 Codex：AGENT=codex，AGENT_HOME 为环境变量 CODEX_HOME（已设置且非空时），否则为 ~/.codex。如果你是 Claude Code：AGENT=claude，AGENT_HOME 为 CLAUDE_CONFIG_DIR（已设置且非空时），否则为 ~/.claude。"~" 指我的用户主目录。
2. 确认已安装 git、Node.js 20 或更新版本、corepack（"corepack --version" 必须能运行）和 cloudflared，缺什么就自己装（macOS 用 brew；Windows 用 winget，cloudflared 的包名是 Cloudflare.cloudflared；Linux 用系统包管理器）。只有需要管理员权限时才问我。
3. 把 https://github.com/FinalHope487/agent-with-chatgpt 克隆到 ~/agent-with-chatgpt。如果该文件夹已存在，先确认它就是这个仓库，并执行 "git status --short"。如果工作区干净，执行 "git pull --ff-only"。如果有本地修改，或者它是别的仓库，就停下来告诉我原因。不得覆盖或丢弃任何已有文件。
4. 在该文件夹里依次执行 "corepack pnpm install" 和 "corepack pnpm build"。任何一步失败，就停下来把错误给我看。
5. 把整个 skill/agents-with-chatgpt/ 文件夹复制到 AGENT_HOME/skills/agents-with-chatgpt/（已有旧版就覆盖）。然后在复制后的文件夹里打开属于你的 reference 文件：你是 Codex 就打开 references/codex-with-chatgpt.md，你是 Claude Code 就打开 references/claude-with-chatgpt.md。把其中的 <ACTUAL_CHECKOUT_PATH> 替换为克隆文件夹的绝对路径。
6. 阅读 AGENT_HOME/skills/agents-with-chatgpt/SKILL.md，再阅读第 5 步的那个 reference 文件。先按其中的 "Resolve existing Hub state" 查找现有 Hub。只有该 Hub 确实需要时，才针对我当前的项目严格执行 "Workflow: first-time setup"；否则沿用现有 Hub，注册当前项目并绑定本次对话。使用唯一共享的 hub 连接，不要为这个项目单独创建连接器。
7. 只有你自己做不到的事才问我：登录 ChatGPT 或 Cloudflare、验证码、二次验证、授权确认，或配置流程要求我做的选择。每次只给我一个操作。没有亲自确认过的浏览器步骤，不得说已经完成。
8. 配置成功后，如果 AGENT_HOME/agents-with-chatgpt-involvement.md 不存在，就阅读已安装 Skill 文件夹里的 references/involvement-setup.md，向我进行一次这段简短的访谈。文件已存在就跳过这一步。
9. 最后给出下面的检查清单，每行写 PASS 或 FAIL：构建成功、Skill 已安装、ChatGPT 已连接、文件读取测试。文件读取测试要写下 "workspace add --json" 返回的 workspace.id，以及 ChatGPT 读取我项目的一个顶层文件后通过 workspace_info 返回的 workspaceId，两者完全一致才算 PASS。只要有一行 FAIL，就说明安装未完成并说明原因。
```

安装就这些。之后对 Agent 说：

> 使用 Codex with ChatGPT 完成 `<你的任务>`。

（Claude Code 则说"使用 Claude with ChatGPT 完成 …"。这些说法就是已安装的 Skill 会响应的触发语。）

首次配置通常需要你登录 ChatGPT 并批准连接器。Quick Tunnel 不需要域名，也不需要 Cloudflare 账号；固定域名是可选的（见下文）。

## 它是怎么工作的

```text
你描述一个任务
        |
        v
ChatGPT（网页版）      通过 MCP 连接器做规划与审查
        |
        v
Codex / Claude Code   修改文件、执行命令、运行测试
        |
        v
ChatGPT（网页版）      独立检查真实的 Git Diff
        |
        v
完成，或继续做针对性的修正
```

ChatGPT 负责思考和审查，**Agent 始终全权负责执行**。双方只交换很短的结构化消息，ChatGPT 自己从工作区按需读取资料，所以不会把文件内容、Diff 或日志贴进聊天。

这样可以减少 Agent 原本要做的规划和审查工作，但不会让 Agent 的 Token 消耗归零，也不保证固定的节省比例。

## 一次配置，多个项目

默认是 **hub 模式**：整台机器只有一个本地 Bridge、一个公网地址和一个 ChatGPT 连接器。每个项目第一次使用时注册到 hub 即可：

```bash
c2c workspace add -w <项目路径> --json
c2c doctor -w hub --json
```

`c2c` 是本仓库的命令行工具。没有全局命令时用 `node "<checkout>/bin/c2c.js" <命令>`。这些都由你的 Agent 代劳。如果 doctor 返回 `chatgptRepair.needed: true`，应保留该报告并按 Skill 的重连流程完成修复后再继续工作；后续返回 `needed: false` 不代表尚未完成的修复已取消。

**连接方式。** Cloudflare Quick Tunnel 不需要域名，但重启后地址会变，需要重建 ChatGPT 连接器。如果你有 DNS 托管在 Cloudflare 的域名，可以获得固定地址、减少修复操作（只需设置一次：`c2c prefs set --default-zone <域名>`）。固定域名不是必需的。

## 更新

已安装的 Skill 每次被使用时，大约每天会做一次带缓存的更新检查。发现新版本时，Agent 会先更新自己，再继续你的任务。它不是后台服务，只有使用 Skill 时才会检查。

想马上更新，贴这一段：

```text
请更新 "Agent with ChatGPT"。按顺序执行以下步骤。

1. 先判断你自己是谁。Codex：AGENT_HOME 为环境变量 CODEX_HOME（已设置且非空时），否则为 ~/.codex，你的 reference 是 references/codex-with-chatgpt.md。Claude Code：AGENT_HOME 为 CLAUDE_CONFIG_DIR（已设置且非空时），否则为 ~/.claude，你的 reference 是 references/claude-with-chatgpt.md。
2. 阅读 AGENT_HOME/skills/agents-with-chatgpt/SKILL.md 和该文件夹里属于你的 reference 文件。reference 中 "checkout lives at:" 那一行给出仓库文件夹（checkout），不要再克隆第二份。
3. 在 checkout 里执行 "git status --short"。如果有本地修改，要保留它们。如果无法安全地保留并恢复，就停下来告诉我。
4. 严格按 reference 里的 "Workflow: update" 执行。如果用了 "git stash"，之后必须执行 "git stash pop"，并再次执行 "git status --short" 确认，才能说成功。绝不能重置或清除我的修改。
5. 执行：node "<checkout>/bin/c2c.js" update-check --force --json。告诉我版本号，并对本次更新报告 PASS 或 FAIL（所有步骤都成功才能报 PASS；只有结果为 checked: true 且 updateAvailable: false 时才能说已是最新版本），同时列出没有完成的步骤。
```

如果出现异常，先更新，再看[故障排查](docs/troubleshooting.md)。

## 告诉 Agent 什么时候该用 ChatGPT（可选）

默认情况下，Agent 会按任务范围自己判断：什么时候调用 ChatGPT、要不要新开 ChatGPT 对话、要求它回传什么形式的结果。在 C2C 工作流中，ChatGPT 担任只读的规划与审查角色，除非你明确要求 ChatGPT 做某项修改，否则所有修改都由 Agent 完成。

安装时会问你一次这些问题；之后随时说 **"设置 ChatGPT 介入偏好"** 可以重新设置。如果文件仍不存在，Skill 在第一次被使用时也会问一次。Agent 会用内置的提问工具问你几个问题（哪些场合交给 ChatGPT、哪些不要、调用前要多给它什么背景、希望它以什么形式回答），再把结果存成一份很短的建议文件 `agents-with-chatgpt-involvement.md`，放在 Agent 的主目录里。它只是建议：不会覆盖 Skill 的规则，没回答的项目就由 Agent 自行判断，删掉这个文件即可恢复默认。

## 安全与限制

- **受控的文件写入。** 连接器提供六个写入工具：五个文本文件工具（`create_file`、`write_file`、`edit_file`、`append_file`、`delete_file`）和用于 DOCX 的 `edit_document`。它们需要 `workspace.write` OAuth 权限，客户端未明确请求权限范围时，新的授权默认带有该权限（明确请求的权限范围可以不含写入权限）。修改已有文件还必须提供该文件当前内容的 SHA-256，过期的写入会被拒绝；`.git`、`.c2c.json`、`.c2cignore` 受保护。这不是跨进程锁。
- **文档访问。** 用本机带 lxml 的 Python 读取可信的 `.docx` 文件并做有限编辑。编辑和页面渲染还需要 Windows 与 Microsoft Word；页面渲染另需 Poppler。
  依赖不会自动安装。详见[文档访问](docs/document-access.md)。
- **默认关闭，由你批准。** 每个项目的远程写入在你批准之前都是关闭的；对应命令是 `c2c workspace enable-write -w <project> --yes`，Agent 只在你同意后执行；第一次想让 ChatGPT 改文件时，Agent 会来问你。`c2c workspace write-status` 查看状态，`c2c workspace disable-write` 再次关闭，都不需要重启。在项目的 `.c2c.json` 里设置 `"allowWrite": false` 可以彻底禁止写入；该文件本身不可被远程写入，只有你能修改。写入功能上线前签发的令牌仍是只读，重新授权后才会获得写入权限。
- **不能执行命令。** 服务端没有 Shell、测试运行器、安装依赖或 git 提交工具。
- **由你的 Agent 执行。** 默认情况下 ChatGPT 只负责规划与审查，修改、命令、测试和提交都在本地完成；只有你明确要求时，ChatGPT 才会写入。上面的批准由桥接服务强制执行，但某次写入是否确实是你要求的，只是 Skill 遵守的约定，不是强制限制：要保证只读，请保持写入关闭。
- **需要授权。** 公网连接需要 OAuth 和一次性配对码，令牌只以哈希形式保存。
- **白名单。** 只有已注册的项目可以被访问。常见的密钥文件默认被屏蔽，还可以用 `.c2cignore` 增加排除规则。
- **共享边界。** 一个 hub 连接可以读取**所有**已注册项目，并修改其中允许写入的项目。不想通过它被访问的仓库，不要注册。
- **登录仍需你来做。** ChatGPT 登录、Cloudflare 登录（仅固定域名时需要）、验证码和二次验证由你完成。你需要一个支持自定义 MCP 连接器的 ChatGPT 方案，其使用额度限制依然适用。

详情（含写入的具体语义）：[安全说明](docs/security.md) · [架构](docs/architecture.md) · [协议](docs/protocol.md) · [路线图](docs/roadmap.md)

## 开发者

需要 Node.js 20+、Git、Corepack（pnpm），公网连接还需要 cloudflared。

```bash
corepack pnpm install
corepack pnpm build
corepack pnpm test
corepack pnpm typecheck
```

非官方社区项目，与 OpenAI、Anthropic 无隶属关系，也未获得其背书。

## 致谢

派生自 [XiaoDuoYa/codex-with-chatgpt](https://github.com/XiaoDuoYa/codex-with-chatgpt) 及 [FinalHope487](https://github.com/FinalHope487/codex-with-chatgpt) 的多项目 Hub 版。[MIT](LICENSE)。

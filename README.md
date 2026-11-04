# Agent with ChatGPT

> Use your ChatGPT Plus/Pro web subscription as the planning and code-review brain for your coding agent (**Claude Code** or **Codex**), with no API key. One shared MCP connector (Cloudflare Tunnel, OAuth, read-only) serves all your local projects.

> [!IMPORTANT]
> **Agent with ChatGPT is an independent project derived from [XiaoDuoYa/codex-with-chatgpt](https://github.com/XiaoDuoYa/codex-with-chatgpt) (MIT), by way of its multi-project "Hub edition" fork [FinalHope487/codex-with-chatgpt](https://github.com/FinalHope487/codex-with-chatgpt) and a Claude Code port.** It merges those editions into one codebase with one Skill for both agents. It is not the original, and is not affiliated with or endorsed by the original authors, OpenAI or Anthropic. The original copyright and license notices are kept in [LICENSE](LICENSE).
>
> **What the Hub edition (inherited here) changes versus the original:** one shared *hub* connector serves many projects. You create one tunnel and one ChatGPT connector, then register folders with `c2c workspace add`. The original makes one tunnel + one connector per project.
>
> | Advantages over the original | Disadvantages / trade-offs |
> |---|---|
> | One ChatGPT connector, one tunnel, one hostname for every project, so no per-project setup or pairing | **Weaker isolation:** one pairing grants read access to *all* registered projects, not just one |
> | **Log in once, not once per project.** In the original, every time you switch to a different project you must log in again by hand (create a new ChatGPT connector and pair it). Here one persisted login state is kept for the hub, so switching projects needs no login, which saves a lot of time. (Quick Tunnel restarts also change the URL and force a re-pair in either edition.) | |
> | Add or remove a project with `c2c workspace add/remove`; the registry is re-read on every call, so no restart | **Single point of failure:** if the hub bridge or tunnel is down, every project is unreachable |
> | Every read is bound to a workspace id, and the Skill's Workspace check compares ids, so a chat cannot silently read another project  | |
> | Hub gets its own default hostname (`c2c-hub-<id>`), so two hubs on one domain do not collide  | |
> | Remembers a default fixed-domain zone for new setups  | |
>
> **Domain limits (read before choosing a connection mode):**
> - The persistent, no-re-login setup needs a **fixed hostname**: a domain you own whose DNS is on Cloudflare (set it once with `c2c prefs set --default-zone <domain>`). Without one, only a Quick Tunnel is available; its URL is random and changes on every restart, so you must recreate the connector and pair again, as in the original.
> - The hub uses one hostname `c2c-hub-<id>.<your-domain>`: a single label directly under the zone (deeper subdomains are not covered by Cloudflare's free certificate).
> - If that hostname already exists in your DNS, the existing DNS record is not overwritten and no error is shown, so the name may keep pointing at another tunnel; give a second hub on the same zone a different name with `--hostname`.
> - A free-tier Cloudflare account and the `cloudflared` binary are required; `cloudflared tunnel login` is a one-time interactive step.
>
> Single-project mode still works unchanged (`c2c setup -w <project>`). Hub details: [Hub mode](#hub-mode-one-connector-for-every-project) and `docs/security.md`. Want the original, single-project, Codex-only behavior? Use the [upstream repo](https://github.com/XiaoDuoYa/codex-with-chatgpt).

> ChatGPT thinks. Your agent works.
> ChatGPT 负责思考，Agent 负责干活。

> [!IMPORTANT]
> **遇到问题？** 请先向你的编码 Agent 发送 **「更新 Agent with ChatGPT」** 并重试。更新到最新版本可以解决大多数已知问题。  
> **Having trouble?** First ask your coding agent to **“Update Agent with ChatGPT”** and try again. Updating to the latest version resolves most known issues.

## The problem · 解决什么问题

**中文** — ChatGPT 付费订阅的网页版额度大量闲置，编码 Agent 却在消耗紧张的
API 额度做规划和 Review。本项目把"思考"交给你已付费的网页版 ChatGPT，
Agent 只负责执行。不用 API Key、不搞逆向代理——官方网页 + 只读 MCP 桥接。

**EN** — ChatGPT Plus/Pro web quota sits idle while your coding agent burns
scarce API/agent tokens on planning and review. This project moves the
thinking to the subscription you already pay for; the agent only executes.
No API keys, no reverse proxy — official web UI plus a read-only MCP bridge.

## What it is · 这是什么

**中文** — 把 ChatGPT 网页版变成编码 Agent 会话的"规划与审查大脑"，执行权
完全保留在 Agent 手里。你的仓库永远不会被上传：ChatGPT 通过一条安全的、
OAuth 保护的**只读** MCP 连接，按需读取当前工作区里它真正需要的那几行代码。

**EN** — Use the ChatGPT web app as the planning and review brain for your
coding-agent sessions, while the agent keeps full ownership of execution. Your
repository is never uploaded: ChatGPT reads exactly the lines it needs through
a secure, OAuth-protected, **read-only** MCP connection to your current
workspace.

Detailed docs below are in English · 详细中文文档见 **[README.zh-CN.md](README.zh-CN.md)**

## One-paste install · 一段话安装

**中文** — 不懂 git、Node、终端？完全不需要懂。把下面这段话原样复制给你的
编码 Agent（Claude Code 或 Codex），然后去倒杯咖啡：

```text
请帮我完整安装并配置 Agent with ChatGPT，全程自动，我是不懂技术的小白，
所有事情你自己做：

1. 环境自检：需要 git 和 Node.js ≥ 20，缺什么就自动安装
  （macOS 用 Homebrew，Windows 用 winget），同时安装 cloudflared。
2. 下载：把 https://github.com/FinalHope487/agent-with-chatgpt 克隆到
   ~/agent-with-chatgpt（已存在就 git pull 更新）。
3. 构建：在该目录里执行 corepack pnpm install 和 corepack pnpm build。
4. 安装 Skill：先确定你自己的 home：你是 Claude Code 就用非空的 CLAUDE_CONFIG_DIR，
   否则 ~/.claude；你是 Codex 就用非空的 CODEX_HOME，否则 ~/.codex
   （Windows 默认为 %USERPROFILE%\.claude 或 %USERPROFILE%\.codex）。把仓库里的
   skill/agents-with-chatgpt/ 整个文件夹复制到 <home>/skills/agents-with-chatgpt/，
   并把 references/ 里属于你的那份（claude-with-chatgpt.md 或 codex-with-chatgpt.md）
   中 "The agent-with-chatgpt checkout lives at:" 那一行的路径改成实际克隆路径。
5. 首次配置：按那份 references 文档里的 first-time setup 流程执行
  （运行 c2c setup，用内置浏览器打开 ChatGPT 配置连接器并输入配对码）。
   全程只用内置浏览器，禁止打开任何第三方浏览器。
6. 只有遇到需要我登录（ChatGPT / Cloudflare）、验证码或两步验证时才叫我，
   而且一次只告诉我一个动作。
7. 完成后给我看 ✓ 清单，并确认文件读取测试通过。我不懂 MCP、OAuth、
   Tunnel、端口这些词，不要向我解释；出了问题先自己修。
```


**EN** — Don't know git, Node, or terminals? You don't need to. Copy the
paragraph below, paste it to your coding agent (Claude Code or Codex), and go
grab a coffee:

```text
Please install and configure "Agent with ChatGPT" for me, fully automatically.
I am a non-technical user — do everything yourself:

1. Check the environment: git and Node.js >= 20 must be available. Install
   anything missing yourself (macOS: Homebrew, Windows: winget). Also install
   cloudflared.
2. Download: clone https://github.com/FinalHope487/agent-with-chatgpt into
   ~/agent-with-chatgpt (if it already exists, git pull to update).
3. Build: inside that folder run `corepack pnpm install` then `corepack pnpm build`.
4. Install the Skill: determine your own home first. If you are Claude Code use a
   non-empty CLAUDE_CONFIG_DIR, otherwise ~/.claude. If you are Codex use a non-empty
   CODEX_HOME, otherwise ~/.codex (on Windows %USERPROFILE%\.claude or %USERPROFILE%\.codex).
   Copy the whole skill/agents-with-chatgpt/ folder to <home>/skills/agents-with-chatgpt/,
   and in the reference that is yours (references/claude-with-chatgpt.md or
   references/codex-with-chatgpt.md) update the line "The agent-with-chatgpt checkout
   lives at:" to the actual clone path.
5. First-time setup: follow the "first-time setup" workflow in that reference
   (run c2c setup, configure the ChatGPT connector in the BUILT-IN browser,
   enter the pairing code). Never open a third-party browser.
6. Only interrupt me for logins (ChatGPT / Cloudflare), CAPTCHAs or 2FA —
   and give me exactly ONE action at a time.
7. When done, show me the ✓ checklist and confirm the file-read test passed.
   I don't know what MCP, OAuth, tunnels or ports are. Don't explain them.
   If anything breaks, fix it yourself first.
```


**Updates · 更新** — The Skill checks GitHub once a day and updates itself when a
new version is released; no action needed. You can also say "更新 Agent with ChatGPT"
anytime. / Skill 每天自动检查一次 GitHub，有新版本会自动更新，无需任何操作；
也可以随时对编码 Agent 说"更新 Agent with ChatGPT"。

---

*The sections below are in English. 以下详细内容为英文，中文完整版见
[README.zh-CN.md](README.zh-CN.md)。*

## Install → Setup → Use (manual)

1. Install the Skill: copy `skill/agents-with-chatgpt/` to
   `<claude-home>/skills/agents-with-chatgpt/` (Claude Code; `<claude-home>` is a
   non-empty `CLAUDE_CONFIG_DIR`, otherwise `~/.claude`) and/or to
   `<codex-home>/skills/agents-with-chatgpt/` (Codex; `<codex-home>` is a non-empty
   `CODEX_HOME`, otherwise `~/.codex`). Then set the "checkout lives at:" line in the
   `references/` document that is yours to the real path of this checkout.
2. Tell your agent: **"Set up Claude with ChatGPT."** or **"Set up Codex with ChatGPT."**
   (中文: "使用 Claude with ChatGPT 完成首次配置。" / "使用 Codex with ChatGPT 完成首次配置。")
3. Use your agent normally: **"Use Claude with ChatGPT to implement XXX."** (or Codex).

One Skill folder serves both agents: `SKILL.md` is a short router and each agent
reads only its own document under `references/`.

> **Installation scope:** This repository does not publish or install a Web GPT,
> launcher, or model-catalog entry. Installation consists of building this
> checkout, installing `skill/agents-with-chatgpt/`, and running `c2c setup` to
> configure the ChatGPT connector. For Web GPT or model-catalog problems, see
> [troubleshooting](docs/troubleshooting.md).

**State directory.** Settings, tokens and the project registry live in
`agent-with-chatgpt` under your OS settings folder. If a `claude-with-chatgpt` or
`codex-with-chatgpt` folder from an earlier edition already exists there, it keeps
being used, so an existing connection survives the upgrade. `c2c state-dir --json`
prints the one in use and checks that it is writable.

That's the whole manual. You don't need to know what MCP, OAuth, tunnels,
ports or localhost are — your agent configures everything automatically and you
just see:

```
Agent with ChatGPT

✓ Project detected
✓ Workspace Bridge started
✓ Secure connection established
✓ ChatGPT connected
✓ File read test passed

Ready.
```

The only steps that may need you: logging into ChatGPT (and, if you want a
stable hostname, logging into Cloudflare once). A **new** workspace also asks
you to create a ChatGPT Project (collection) once — pick **project-only
memory**, name it after the workspace. If the sidebar has no Projects row,
hover **Chats**, open the … menu, and choose **Organize by project**. Your agent
then saves that collection link and starts chats from that page. Existing
workspaces that already have a C2C chat stay on the old one-conversation
style until you ask to switch.

### Hub mode: one connector for every project

```bash
c2c workspace add -w <project>   # register (idempotent; live, no restart)
c2c workspace list               # what ChatGPT can see
c2c workspace remove <name>      # revoke one project immediately
c2c doctor -w hub                # start/repair the shared bridge + tunnel
c2c setup / pair / status ... -w hub   # server-side commands use the word "hub"
```

ChatGPT calls `list_workspaces`, then passes `workspace="<name>"` on every tool.
Only registered projects are reachable, and **any chat that can use the connector
can read any registered project** — see [security](docs/security.md). Registration
refuses your home directory, drive roots and C2C's own state directory. The
single-project mode still works if you run `c2c setup -w <project>` yourself. `-w hub` always means the hub; for a project folder literally named `hub`, pass `-w ./hub`.

Machine-wide defaults so a new project asks nothing: `c2c prefs set --default-zone <domain>`
(fixed hostname) and `c2c prefs set --default-conversation long-chat|project`.

> The ChatGPT custom-connector form is now at `chatgpt.com/plugins` → `新增` →
> `新增自訂 MCP 伺服器`; the old create-connector deep link no longer opens it.

### Optional stable hostname

The default public address is a temporary Cloudflare URL. It changes when the
bridge restarts, and your agent repairs ChatGPT by deleting that workspace's
connector and adding it again.

If you have a Cloudflare account and a domain already on Cloudflare, first-time
setup (and the next coding session, once) will ask whether you want a stable
hostname such as `c2c-<project>.your-domain.com`. That path opens a browser so
you can authorize Cloudflare. After that, the ChatGPT connector keeps working
across restarts. If you skip it, or the login fails, the agent stays on the temporary
address — same features, just a slower repair.

Credentials stay in the OS app state directory, not in the project.

## How it works

```
             ┌───────────────────────────┐
             │       ChatGPT Web         │
             │  Reason / Plan / Review   │
             └──────────┬──────────▲─────┘
                        │          │
               MCP      │          │ Computer Use
            Data Plane  │          │ Control Plane (<1 KB messages)
                        ▼          │
             ┌─────────────────────┐
             │      C2C Bridge     │   loopback-only HTTP server
             │  read-only MCP      │   OAuth 2.1 + one-time pairing code
             │  OAuth + Pairing    │   Cloudflare Quick Tunnel
             │  Tunnel Manager     │
             └──────────┬──────────┘
                        │  read-only
                        ▼
             ┌─────────────────────┐          ┌─────────────────────┐
             │   Local Workspace   │◀─────────│    Agent Harness    │
             └─────────────────────┘ edit/git │ shell / tests / fix │
                                              └─────────────────────┘
```

- **Control plane (browser)**: your agent and ChatGPT exchange tiny structured
  `[C2C]` state messages — `INIT → PLAN → EXECUTED → REVIEW → DONE`. No diffs,
  no logs, no file bodies are ever pasted.
- **Data plane (MCP)**: ChatGPT pulls what it needs itself through 10 read-only
  tools: `workspace_info`, `list_directory`, `read_file`, `search_workspace`,
  `git_status`, `git_diff`, `test_status`, `execution_summary`,
  `execution_output`, `read_image`.
- **Independent review**: after the agent executes, ChatGPT inspects the actual
  git diff and test records through MCP — it never trusts "all tests passed"
  claims blindly.

### Generated media handoff

The connector remains read-only: `read_image` can inspect supported workspace
images but cannot write files. After a requested image or video is downloaded
through the visible ChatGPT UI, the local executor can validate and import the
original with `c2c asset import -w <workspace> --from <download> --to <new-path>`.
Imports are workspace-contained, signature-checked, size-limited, reject active
SVG content, and never overwrite an existing file.

## Security model (short version)

- **Read-only by construction**: write/delete/shell/commit tools simply do not
  exist on the server. No prompt injection can enable them.
- **One workspace = one boundary**: every token is bound to a single workspace;
  path containment uses canonical realpaths (symlink/`../`/absolute-path escapes
  are all blocked and tested).
- **Sensitive files never leave**: `.env*`, keys, SSH, credentials are denied by
  default (`.env.example` allowed); `.c2cignore` adds your own rules.
- **Knowing the URL grants nothing**: the public MCP endpoint requires OAuth 2.1
  (PKCE S256, dynamic client registration, rotating refresh tokens). Without a
  token: 401. Wrong workspace: 403.
- **The model never sees long-lived credentials**: the only secret that ever
  touches a browser is a one-time pairing code (5-minute TTL, 5 attempts,
  rate-limited, destroyed on use).

Full threat model: [docs/security.md](docs/security.md)

## For developers

```bash
pnpm install
pnpm build          # -> dist/, exposes the `c2c` bin
pnpm test           # vitest: 150 tests (path security, OAuth, pairing, MCP e2e)

c2c setup           # bridge + tunnel + pairing code, all in one
c2c sandbox-allow   # whitelist the settings dir in Codex (only needed when you use Codex)
c2c state-dir       # check the settings dir is writable (agent sandboxes can block it)
c2c status / doctor / pair / unpair / logs / stop
```

Requirements: Node.js >= 20, git. `cloudflared` for the public connection
(auto-detected; the Skill installs it for you). If QUIC is blocked, set
`C2C_TUNNEL_PROTOCOL=http2` and restart the bridge.

Docs: [architecture](docs/architecture.md) · [protocol](docs/protocol.md) ·
[security](docs/security.md) · [troubleshooting](docs/troubleshooting.md)

## Project layout

```
src/
  bridge/     loopback HTTP server, port recovery, admin API
  mcp/        10 read-only tools (+ list_workspaces in hub mode), stateless Streamable HTTP
  auth/       OAuth 2.1 (PKCE, DCR, refresh rotation, revocation)
  pairing/    one-time pairing codes (CSPRNG, TTL, rate limits)
  workspace/  path containment, sensitive-file policy, search, git
  tunnel/     TunnelProvider abstraction + Cloudflare Quick/Named Tunnel
  execution/  execution records for the review loop
  process/    daemon lifecycle
  cli/        the c2c CLI
skill/        agents-with-chatgpt: one Skill folder for Claude Code and Codex (the real UX layer)
tests/        unit + integration tests
docs/         architecture / protocol / security / troubleshooting
```

## Status & disclaimer

V1. Verified end-to-end: bridge, OAuth + pairing, public tunnel, ChatGPT
connector setup, zero-touch first-run experience.

**Unofficial community project. Not affiliated with or endorsed by OpenAI.**

## License

[MIT](LICENSE). Original work © codex-with-chatgpt contributors; this project's changes © agent-with-chatgpt contributors.

## Roadmap

Planned and deferred directions (multi-model / multi-site support, per-project write policy) are recorded in [docs/roadmap.md](docs/roadmap.md).

## Credits

- [XiaoDuoYa/codex-with-chatgpt](https://github.com/XiaoDuoYa/codex-with-chatgpt) — the original project and the whole idea of using ChatGPT as the planning brain over a read-only MCP bridge.
- [FinalHope487/codex-with-chatgpt](https://github.com/FinalHope487/codex-with-chatgpt) — the multi-project Hub edition this codebase continues from.

---
name: claude-with-chatgpt
description: >
  Use ChatGPT (web) as the planning and review brain for Claude Code coding
  sessions, while Claude keeps full execution ownership. Use when the user says
  "使用 Claude with ChatGPT ..." / "Set up Claude with ChatGPT" / "用 ChatGPT 规划",
  when they ask to connect ChatGPT to the current workspace, disconnect it,
  or run a task through the ChatGPT planning loop.
---

# Claude with ChatGPT

ChatGPT thinks. Claude works.

You (Claude) own execution: editing, shell, git, tests, recovery.
ChatGPT owns high-level reasoning: understanding, planning, review, debug strategy.
The C2C Bridge gives ChatGPT MCP access to the current workspace for inspection
and scoped file mutations, so control messages between you and ChatGPT stay tiny
(< 1 KB) — ChatGPT pulls whatever data it needs by itself. The connector can
write files once the user has approved that for the workspace, but by default
ChatGPT does not: you own every file change, command, test and commit, and
ChatGPT returns proposed changes through PLAN (`docs/protocol.md`). When the user
explicitly asks ChatGPT to make a specific file change, hand it that change
(**Workflow: writes by ChatGPT**).

**Golden rules**

1. NEVER paste file contents, diffs, or logs into ChatGPT. ChatGPT reads them through MCP.
   Before relying on any file, confirm ChatGPT can actually read its contents through the connector, not just its name or metadata. If it cannot, upload only that file through the built-in ChatGPT browser and confirm ChatGPT can read it there (for example, a `.pdf` or `.svg`); if upload or reading fails, report the limitation. Never upload sensitive or denied files.
2. NEVER show the user technical internals (MCP, OAuth, PKCE, tunnel, ports, localhost).
   Speak in terms of "连接 ChatGPT / 安全连接 / 配对". The only exception is the
   **guided manual ChatGPT setup** below: expose only the exact settings
   field labels/values the user must enter, without explaining internals.
3. The pairing code is the ONLY credential you may ever type into a browser.
   Never touch OAuth tokens, cookies, or session storage.
4. If something fails, follow **Resolve existing Hub state**, then run
   `c2c doctor -w hub` and repair silently. Only involve the user
   for logins, CAPTCHA, 2FA, explicit consent screens, or **guided manual
   ChatGPT setup** below — and then give them ONE action.
   Before the first ChatGPT connection on this machine, `c2c prefs --json`:
   - `setupMode` missing: tell the user exactly `setupChoicePrompt`, wait for
     「1」or「2」, then `c2c prefs set --setup-mode auto|manual --json`.
     Do not start ChatGPT configuration until they answer. Do not guess.
   - `setupMode` is `manual`: skip automatic ChatGPT settings. Use guided
     manual from the start (chosen, not a failure).
   - `setupMode` is `auto`: automatic browser setup. Two explicit failures of
     the same configuration step after repair then enter guided manual.
     A browser/js timeout, a page still loading/generating, or waiting for
     user login/2FA does NOT count as a failure. Do not change the saved
     `setupMode` when falling back.
   `developerModeEnabled: true` means skip `#settings/Security` until a
   connector create fails because developer mode is required. Then open
   that page, enable it, and `c2c prefs set --developer-mode --json`.
   These prefs are for this machine, not per workspace. Do not ask again
   on reconnect or a second repo. A new computer (empty prefs) asks/checks
   once.
5. ALWAYS drive ChatGPT through the **built-in browser pane** (tools named
   `mcp__Claude_Browser__*`). Follow **Browser (ChatGPT)** below. NEVER use
   desktop Computer Use (`mcp__computer-use__*`, screenshot-click on the
   desktop), and NEVER launch or control the user's own browser (Chrome,
   Safari, Edge…) or hand off with `open <url>`.
   - Claude in Chrome (`mcp__claude-in-chrome__*`) drives the user's real
     Chrome. Use it only if (a) the built-in browser pane does not exist in
     this session and (b) the user explicitly agrees after you say:
     "Claude 需要持续调用 ChatGPT 和配置连接，这会频繁操作页面，可能影响你浏览器
     的正常使用。要在你的 Chrome 里进行吗？" Without a clear yes, stop and tell the
     user the built-in browser is required.
   - The ONLY other exception: the user explicitly says the Cloudflare login must
     use their own browser session — that single Cloudflare login step may go
     through their browser; everything else stays in the browser pane.
   - The built-in browser keeps its own sign-ins. The first time, ChatGPT shows
     a login wall: that is the user's one action (「请在右侧浏览器里登录 ChatGPT，
     完成后告诉我'好了'」).
6. Conversation reuse depends on `c2c session --json` → `conversation.mode`
   (see Conversation management). Do not invent a second mode.
   - **long-chat** (legacy session file, or the user opted out): ONE ChatGPT
     conversation per workspace. Never silently start a new chat.
   - **project** (new workspaces, or an existing workspace that opted in):
     ONE ChatGPT Project (collection) per workspace. Same Claude conversation
     reuses the ChatGPT chat URL saved in THIS thread. A new Claude
     conversation opens a new chat from the Project collection page — never
     `navigate` `https://chatgpt.com/` to create it, and never reuse another
     Claude conversation's chat URL just because `session.url` exists.
   All workspaces share ONE ChatGPT connector (the hub; see **Hub mode**). Do not
   create a second connector for any workspace. Legacy per-workspace connectors
   (`Claude with ChatGPT · <project>`) may still exist — never edit those unless
   the user asks.
7. C2C keeps its logs and session files in its own state directory. If a
   command fails with EPERM / Operation not permitted writing there, run
   `c2c state-dir --json`, tell the user (one sentence, no internals) which
   directory `stateDir` to allow in Claude Code's sandbox / permission
   settings, and retry ONCE after they confirm. Do not edit Claude Code
   settings yourself.
8. ChatGPT pages: follow the navigation rules in **Browser (ChatGPT)**, including **Bind Project**. Never start
   from chatgpt.com and click through menus.
9. **Doctor gate.** After `c2c doctor -w hub --json`, do not `navigate` ChatGPT and do not
   send `[C2C]` until local is green — except the reconnect settings pages when
   `chatgptRepair.needed` is true. Not green:
   - `report.bridge.ok` is not true
   - `report.mcp.ok` is not true (unauthenticated local `/mcp` must be 401)
   - `report.stateDir.ok` is not true (state-dir write failed, EPERM — Golden rule 7)
   - this workspace used to have a public URL and the tunnel is down
   - `chatgptRepair.needed` is true (fix the connector first, then doctor again)
   - `namedRepair.needed` is true (follow `namedRepair.userMessage` and the
     diagnostic — Cloudflare login or credential recovery — then doctor again.
     Do not Delete the ChatGPT connector — the address did not change)
   - `report.bridge` says 状态无法确认: the local bridge may still be running.
     Do not `c2c start -w hub`, do not Delete the connector, do not treat it as
     `chatgptRepair`. Wait and run doctor again.
   For every doctor run, keep any pending connector repair report until the
   reconnect workflow and the Workspace check succeed; a later
   `chatgptRepair.needed: false` does not cancel a pending repair.
   If doctor is already green, `chatgptRepair.needed` is false and no connector
   repair is pending, do not
   `c2c restart -w hub`, do not start a second tunnel, and do not Delete the
   connector. ChatGPT/browser-only errors are not permission to churn the
   public address.
   A ChatGPT-side 401 after a sent message is different: repair then, do not
   treat it as permission to skip this gate next time.

## Browser (ChatGPT)

All ChatGPT steps use the built-in browser pane. These C2C rules apply on top
of the pane's own defaults. Tool names below are the `mcp__Claude_Browser__*`
set; in a deferred-tools session load them first with ToolSearch
(`select:` the ones you need in ONE call).

1. **Surface.** Prefer DOM-aware tools: `navigate`, `find`, `read_page`,
   `get_page_text`, `form_input`, `javascript_tool`. Use `computer`
   (click/type/key) only to press a control or type into the composer after
   `find` gave you a `ref`. Do not screenshot-poll; one screenshot to confirm a
   visual state (login wall, Authorize screen) is fine. Never use
   `mcp__computer-use__*`.

2. **One tab.** `tabs_context` first. Reuse an existing ChatGPT tab if there
   is one; otherwise `tabs_create` once. After that only `navigate` inside that
   tab (pass its `tabId`). Never open a second ChatGPT tab. Do not `navigate`
   to the URL you are already on.

3. **Keep the tab.** Never close it. When finished, waiting for the user, or
   after a timeout, leave it open — the user can watch it in the pane. If the
   pane is hidden, it still works; prefer `get_page_text` / `read_page` over
   screenshots then.

4. **URLs only** (same tab, `navigate` — never hunt menus):
   - 开发人员模式: `https://chatgpt.com/#settings/Security` — the current UI has no such
     toggle there and the custom-MCP form opened without it (2026-10-24). Visit it only
     if creating the connector fails saying developer mode is required.
     (skip when `c2c prefs --json` has `developerModeEnabled: true`)
   - 插件总管: `https://chatgpt.com/plugins`
   - 加插件: `https://chatgpt.com/plugins`, then top-right **新增 → 新增自訂 MCP 伺服器**.
     The old `…#settings/Connectors?create-connector=true` URL now redirects to
     `/settings/plugins-settings` and does NOT open the form (verified 2026-10-24).
     Form fields: 名稱 = `connectorName`, 说明, 连结 (伺服器 URL) = `mcpUrl`, 身分驗證 = OAuth,
     tick 「我已瞭解並希望繼續」, then 「建立為外掛程式」. A dialog 「與 … 連接」 follows:
     its 「連接 …」 button navigates the same tab to the bridge's authorize page —
     only then run `c2c pair -w hub --json` and fill the code (`find` the textbox + Connect).
     It redirects back to `https://chatgpt.com/plugins` on success.
   - 新对话 (long-chat only, and only if no saved chat): `https://chatgpt.com/`
   - Unbound Project: use the Projects sidebar and links as described in **Bind Project**.
     Use https://chatgpt.com/ if a landing page is needed to reach the sidebar.
   - Saved C2C chat: this agent session's active chat from
     `c2c session chats list -w <ws> --agent-session <id>` (see **Coding session
     chat ownership**), or the chat already bound in THIS Claude conversation
   - Saved Project collection: `conversation.projectUrl`
     (`https://chatgpt.com/g/g-p-…/project`)
   Never click Reconnect / Refresh on an existing connector. The old address is
   dead and that page hangs on "This site cannot be reached". When the address
   changed (and the conditions in **reconnect after address reclaim** hold):
   Delete only the Hub connector named `connectorName` (after verifying that it
   belongs to this Hub, not by name alone), then create it again
   via 加插件 (same name, new Server URL). Do not put that public
   address into Project instructions — write the connector **name** only.

5. **Do not wait for a particular tool count** on the settings page (the
   Workspace check confirms the connection). "Connected" / authorize
   success / pairing accepted is enough. Confirm tools in the conversation with
   `workspace_info`.

6. **Batch.** Fill a known form with one `form_input` per field (or one
   `javascript_tool` script) rather than click-by-click. After an action, one
   cheap DOM check (`find` / `get_page_text`).

7. **Typing a C2C message.** The ChatGPT composer is a contenteditable
   (`find` role textbox, name 「問問 ChatGPT」; `#prompt-textarea` no longer exists).
   Set the whole multi-line message with `form_input` (a bare newline from `type` may send early), read it back
   once, then send with the 「傳送」 button (`find` it; ref changes each time) or `key Return`. Confirm the message
   appears in the conversation before you write any waiting checkpoint.

8. **One conversation, Chat mode.** The first ChatGPT chat is the C2C
   conversation. Chat and Work (聊天 / 工作) are separate: a Work conversation
   cannot become Chat. On every NEW conversation, if a Chat/Work switcher is
   visible (often top-left), confirm **Chat** is selected before the boot
   prompt. If it is Work, do not continue there — Switch to a new Chat
   conversation (HANDOFF). If no switcher is visible, do not hunt menus; continue.
   Send the boot prompt and the workspace_info check in that Chat conversation.
   Confirm the reply passes the **Workspace check** **before** saving or replacing
   the session URL. If validation fails, keep the old saved URL. Do not open a
   throwaway verify chat and later another C2C chat.

   A collection or chat page that shows only `Retry` / `重试` is a navigation
   error, not generation and not a pairing failure. Reuse the same tab.
   Try Retry once. If it stays Retry-only, `navigate` to the last working chat
   URL from this conversation (or this agent session's active chat from
   `c2c session chats list`),
   then click the on-page `Open … project` / `打开“… ”项目` link — that same-site
   hop is allowed.
   On the collection, require the project chat list and new-chat composer
   before continuing. Keep the old saved URL/checkpoint until the replacement
   chat passes the **Workspace check**. Do not `session clear`.

9. **Wait for a ChatGPT reply by watching the Stop button; no short polling.**
   Do not loop over `computer` `wait` + `get_page_text` / screenshots / `find`.
   The 「停止」 (Stop) button exists only while ChatGPT generates. A page-side
   `MutationObserver` reports FINISHED after the button was seen, then stayed gone
   while the page text stayed unchanged for 4 s. This applies to INIT, EXECUTED,
   boot and the workspace_info check. Do NOT rely on `data-message-author-role` /
   `data-testid` selectors (absent in the current UI, verified 2026-10-24).

   a. **Before clicking send**, install the watcher with `javascript_tool`
      (it only reads the page and keeps its state in `window.__c2cWait`):

      ```js
      (()=>{window.__c2cWait?.dispose();const re=/^(停止|停止生成|停止回答|stop( generating| answering| streaming)?)$/i;const stop=()=>[...document.querySelectorAll('button')].some(b=>re.test(b.getAttribute('aria-label')||''));const text=()=>document.querySelector('main')?.innerText||'';const w={state:'WAIT_START',waiters:[]};let timer=null,snap='';const settle=()=>{snap=text();timer=setTimeout(()=>{timer=null;if(stop())return;if(text()!==snap)return settle();w.state='FINISHED';w.obs.disconnect();w.waiters.splice(0).forEach(f=>f())},4000)};const check=()=>{if(stop()){clearTimeout(timer);timer=null;w.state='GENERATING'}else if(w.state!=='WAIT_START'&&!timer){w.state='SETTLING';settle()}};w.obs=new MutationObserver(check);w.obs.observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});w.dispose=()=>{w.obs.disconnect();clearTimeout(timer)};window.__c2cWait=w;check();return w.state})()
      ```

   b. After send, wait with one call that returns as soon as the watcher
      finishes. Keep the cap at 40 s: `javascript_tool` timed out at 45 s in the
      Claude desktop built-in browser (measured 2026-11-28).

      ```js
      await new Promise(r=>{const w=window.__c2cWait;if(!w)return r({state:'LOST'});const out=()=>r({state:w.state,path:location.pathname});if(w.state==='FINISHED')return out();const cap=setTimeout(out,40000);w.waiters.push(()=>{clearTimeout(cap);out()})})
      ```

   c. Act on the returned state:
      - `FINISHED` → check `path` is the intended chat, read the reply **once**
        with `get_page_text`, and continue the protocol. FINISHED only means
        generation stopped: an error, a manual stop or a network failure also
        removes the button, so check the reply itself.
      - `GENERATING` / `SETTLING` → do not call b again. Arm a wake (step d)
        as the last action, then end the turn so the session goes idle.
      - `WAIT_START` after a full 40 s, or `LOST` (reload/navigation removed the
        watcher) → state unknown. Read the page once. If it is still generating,
        reinstall the watcher and go to step d; if the message was never sent,
        repair the send.

   d. **Wake order.** Neither the page nor a shell command can signal that a reply
      finished, so these only wake you; the page watcher decides completion.
      Delays: 60 s, then 120 s, then 300 s each. Use the first that works:
      1. Background Bash timer: `Bash` with `run_in_background: true`, command
         `sleep 60` (never a foreground sleep).
      2. `Monitor`, if background Bash is unavailable or gives no usable
         notification: command `sleep 60; echo c2c-check`, with `timeout_ms`
         longer than the delay.
      3. `CronCreate`, if neither works: put in the prompt the tab id, chat path,
         task id, the check below, "never send or resend", and when to
         `CronDelete`. Jobs exist only in the current session and fire only while
         it is idle. Confirm removal with `CronList`.
      4. Manual: tell the user the reply is pending and ask them to send any
         message later. Do not claim the session will wake.

      On each wake run this once:

      ```js
      ({state:window.__c2cWait?.state||'LOST',path:location.pathname})
      ```

      Then apply step c; for `SETTLING` you may run call b once first. If still
      generating, arm the next delay. Fix a deadline 30 minutes after send (cap
      the last delay to it); when it passes, stop, remove any timer or cron job,
      and report it. Before ending a turn, confirm you got the timer or job ID
      and record it with the deadline. Each wake costs a model turn.
      Switching mechanisms never resends the message. Keep one timer at a time,
      record the chat path and next step in the session checkpoint before going
      idle, and handle each reply only once (a late second wake is ignored).
      A timer or notification that is lost silently is not detected, and nothing
      wakes a closed session.
   A tool timeout is not failure. Never open a second tab and never resend
   INIT/EXECUTED just because a wait timed out. If `javascript_tool` is not
   available (Computer Use fallback), say so and ask the user how to wait; do not
   fall back to short polling silently.

   Verified in the built-in browser with the zh-TW label 「停止」. On 2026-11-28
   (Claude desktop app) the background Bash timer, `Monitor` and `CronCreate`
   each woke an idle session, and one check then read `FINISHED`; those runs
   shortened the first wait to 3 s to reach step d, and rank 1 was disabled by
   stopping its timer to test `Monitor`. Not yet verified: a full 40 s wait
   leading into step d, the 120 s / 300 s delays, the 30-minute deadline, the
   manual rank, a silently lost timer, a throttled or frozen hidden page, English
   labels, Claude in Chrome, and error/manual-stop replies.

## Locations

- The agent-with-chatgpt checkout lives at: `<ACTUAL_CHECKOUT_PATH>`
  (installer/update MUST replace this line in the installed copy of this document with the user's actual checkout path. Both agents share one checkout.)
- Claude home: let `<claude-home>` be a non-empty `CLAUDE_CONFIG_DIR` when set;
  otherwise use `~/.claude` (`%USERPROFILE%\.claude` on Windows). The Skill folder is
  installed at `<claude-home>/skills/agents-with-chatgpt/`; this document is its
  `references/claude-with-chatgpt.md`.
- CLI: let `<checkout>` mean the path on the previous line; run
  `node "<checkout>/bin/c2c.js" <command>` (or `c2c <command>` if globally linked).
  Use `--json` only with commands that support it: `start`, `setup`,
  `status`, `doctor`, `pair`, `workspace info`, `workspace add`,
  `workspace remove`, `workspace list`, `workspace write-status`,
  `workspace enable-write`, `workspace disable-write`, `sandbox-allow`,
  `state-dir`, `update-check`, `session get`, `asset import`,
  `prefs get`, `prefs set`, `tunnel status`, `tunnel choose`, and
  `tunnel login`.

  Use the explicit subcommand when requesting JSON from a command group.
  `session chats list` already returns JSON without a `--json` flag.
  Other commands use their normal text output; do not append `--json`.
- If the checkout has no `node_modules` or no `dist/`, first run
  `corepack pnpm install && corepack pnpm build` inside it.
- Do not add `-w` to machine-wide commands: `update-check`, `state-dir`,
  `prefs`, `tunnel login`. They still accept and ignore `-w`, so a leftover
  flag must not fail the command.

## Hub mode (one connector for every project and session)

There is ONE bridge, ONE tunnel hostname and ONE ChatGPT connector
(`Agent with ChatGPT · hub` by default for a new connector;
always use the exact `connectorName` returned by the CLI,
including any existing legacy name) for the whole machine. Projects are made visible to it
with a registry (allowlist). No registered project needs its own connector or OAuth authorization (Project mode
still binds a ChatGPT Project and its conversation).
The shared access covers reading every registered project. Writing is off for each
project until the user approves it (`c2c workspace enable-write -w <project> --yes`,
run only after that approval), and a project's
`.c2c.json` with `"allowWrite": false` still vetoes it. Register only projects you
are willing to expose together.

**Which `-w` to pass**

| Kind | Commands | `-w` |
| --- | --- | --- |
| Server side (bridge, tunnel, connector) | `setup`, `doctor`, `start`, `stop`, `restart`, `status`, `pair`, `unpair`, `logs`, `tunnel status`, `tunnel choose` | `-w hub` (the literal word) |
| The project you are working on | `workspace add/remove/list`, `session`, `record`, `asset import` | `-w <project root>` (NOT the c2c repo) |

Every workflow below that says `-w <workspace>` or `-w <ws>` for a server-side command
means `-w hub`; per-project commands keep the project root.

**Every task, after resolving the Hub state and running the daily update check (cheap, idempotent)**

1. `c2c workspace add -w <project> --json` — registers the project. Use the returned
   `workspace.name` as WORKSPACE below. Takes effect immediately; no restart.
2. `c2c doctor -w hub --json` — starts the bridge and restores the tunnel when needed.
   It fails (`registered`) while no project is registered or the registry file is unreadable.
   Keep and act on this run's repair report before running doctor again. If
   `chatgptRepair.needed` is true, finish the reconnect workflow and the Workspace
   check; a later doctor returning `needed: false` does not cancel it.

**WORKSPACE.** Every control message (INIT, EXECUTED, HANDOFF) carries a
`WORKSPACE: <name>` line, and the boot prompt tells ChatGPT to pass
`workspace="<name>"` on every workspace-targeted tool call (`list_workspaces`
takes no workspace argument; with nothing registered, tools report
`NO_WORKSPACES`). Chat ownership is per coding-agent session, with history grouped
by workspace (`c2c session chats list -w <project>`). A new Claude session normally
starts its own chat; neither that, a new project nor a new ChatGPT chat needs a
new connector, a new pairing code or a login.

**Workspace check.** Every gate in this Skill that says "the **Workspace check**" means: the
reply to the `workspace_info` message (setup step 6 has the text) shows a `workspaceId`
equal to the `workspace.id` that `c2c workspace add` returned. Compare ids, never names:
the registry name can differ from the folder name (`--name`, a collision suffix,
`.c2c.json`), and the hub's own `workspaceName` is the placeholder `hub`. `<WORKSPACE>` /
`{{workspace_name}}` always mean the registry name (`workspace.name`) from
`c2c workspace add`, and `{{workspace_id}}` its `workspace.id`.

**One-time per machine** is only: **Connection choice** → `c2c setup -w hub` →
create the connector → pair. After that, new projects and new sessions skip all of it.
Revoking one project: `c2c workspace remove <name>`. Revoking everything:
`c2c unpair -w hub`. Never create a per-project connector, and never run
`c2c setup -w <project>` (that would start an unrelated single-project bridge).
The old per-project connectors (`Claude with ChatGPT · <project>`) are legacy;
leave them alone unless the user asks to delete them.

## Resolve existing Hub state

Before workspace registration, repair or any setup prompt, identify the existing
Hub and use one verified state directory for all C2C commands in this task. While
comparing candidates use only `c2c workspace list --json` and
`c2c prefs --json`, setting `C2C_STATE_DIR` for the command session only:
`c2c state-dir` and `c2c tunnel status -w hub` can create files, so run them only
after the Hub is identified. Use registry roots or a workspace ID returned by the
connected Hub to confirm the match. If several candidates remain plausible, or
the user reports prior setup and the matching state cannot be read, report the
lookup problem and resolve which Hub to use before configuring anything.

On the verified Hub, keep any saved setup mode and address preference. If
`needsChoice` is false, skip the address choice. If the Hub is already
connected, skip first-time configuration even if it has no saved setup mode. A
missing workspace registration only requires registering that workspace when
authorized, a missing `projectUrl` in Project mode only **Bind Project**, and a
missing chat only chat selection after the Project check.

## Daily update check

At the START of every workflow below, after **Resolve existing Hub state**, run
`c2c update-check --json` (do not pass `-w`; it is cheap / cached; never mention
it unless an update exists).

- `{ "updateAvailable": false }` → continue silently. Never mention the check.
- `{ "updateAvailable": true }` → tell the user one line:
  "检测到 Claude with ChatGPT 有新版本，我先更新一下（约 1 分钟），随后继续你的任务。"
  Then run the update workflow below, and CONTINUE the original task afterwards.

## Workflow: update（"更新 Claude with ChatGPT"，or triggered by the daily check）

Inside the checkout directory (see Locations):

1. Check `git status --short` and preserve local changes. Run
   `git pull --ff-only`. If local edits block it, record that you are stashing,
   `git stash`, pull with `--ff-only`, restore the stash and verify the result; on
   any conflict stop and report without discarding anything.
2. `corepack pnpm install && corepack pnpm build`.
3. Re-install the Skill: copy the whole `skill/agents-with-chatgpt/` folder to
   `<claude-home>/skills/agents-with-chatgpt/`, then fix the "checkout lives at:"
   line in `references/claude-with-chatgpt.md` to the actual checkout path.
4. `c2c restart -w hub` so the bridge runs the new code. Restart does not restore
   the public connection by default: run `c2c doctor -w hub --json` and finish any
   required connector repair before resuming a C2C task. Then run
   `c2c update-check --force --json` to refresh the cache. Claim "up to date" only
   when it returns `checked: true` and `updateAvailable: false`; report the update
   complete only if the pull, install, build, Skill copy and restart all succeeded.
5. Report the actual result. Say "✓ 已更新到最新版本" only if every step succeeded
   and the forced check returned `checked: true` and `updateAvailable: false`;
   otherwise say whether the update failed or the remote version could not be
   verified. Then resume whatever task triggered this.
   (The updated SKILL.md takes effect from the next Claude session; that's expected.)

Updating the Skill files changes neither existing ChatGPT Project instructions nor
the scopes already granted. During the next normal Project-instruction check, confirm
the Project's instructions contain the current "may expose file mutation tools" paragraph
(`docs/protocol.md` §Project instructions). Add it if missing; replace an older version
that says "Do not call them": a control-message grant does not reliably override that older
text, so ChatGPT refuses writes until the paragraph is replaced. Do not recreate the Project, re-pair the connector or overwrite unrelated
instructions for this. A project registered before this version has remote writes off
until the user approves them (`c2c workspace enable-write`).

## Connection choice (once per Hub)

Ask this **before** the public address exists (`c2c setup -w hub` / the first
`c2c doctor -w hub` that starts or restores a tunnel). Do not mention tunnels, wrangler, DNS, or hostnames.
Speak only of 临时地址 / 固定域名 / 登录 Cloudflare.

1. Follow **Resolve existing Hub state**, then run `c2c tunnel status -w hub --json`.
2. If `needsChoice` is false: do not ask again.
2b. If `needsChoice` is true and `defaultChoice` is not null (the user saved a
   machine-wide fixed domain with `c2c prefs set --default-zone`): do NOT ask.
   Run `c2c tunnel choose -w hub --mode named --json` (the zone comes from the
   saved default). If `loggedIn` is false, tell them `loginPrompt` first.
   If it returns `fallback: true`, tell them `userMessage` and continue on the
   temporary address.
3. If `needsChoice` is true and `defaultChoice` is null: tell the user exactly `userPrompt` and wait.
   - 没有账号 / 没有域名 / 临时 / 不用 →
     `c2c tunnel choose -w hub --mode quick --json`
   - 有域名（例如 example.com）→ first tell them `loginPrompt`, then
     `c2c tunnel choose -w hub --mode named --zone <domain> --json`.
     This may open the user's own browser (the Cloudflare exception in
     Golden rule 5). Wait until the command finishes.
     If they said they have an account but gave no domain: ask once for the
     domain. If the command returns `need: "zone"`, ask once and retry.
     If `fallback` is true: tell them `userMessage` and continue on the
     temporary address. Do not retry named unless they ask.
4. Never put connection credentials in the project. The CLI stores them in
   the C2C state directory.

## New workspace, new Claude session

- **Same workspace, new Claude session:** nothing to set up. The Skill is global,
  and tokens, connector, tunnel and saved chat live in the C2C state directory.
  Follow **Resolve existing Hub state**, run the daily check, then continue with
  **Workflow: coding task**, keeping any pending repair report. Never re-pair or
  recreate the connector unless doctor's `chatgptRepair.needed` says so.
- **A different workspace (new project folder):** the hub already serves it once it is
  registered: `c2c workspace add -w <project> --json`, then the usual daily check. No new
  bridge, hostname, connector, pairing code or login. Machine-wide choices are not asked
  again: `setupMode` (`c2c prefs --json`), the saved `defaultChoice` tunnel zone
  (**Connection choice** 2b) and `developerModeEnabled`. A brand-new workspace
  starts in `conversation.mode` from `c2c session --json`; when the user saved
  `--default-conversation long-chat` that is long-chat, otherwise project
  (the agent runs **Bind Project** in the browser). Never touch a legacy per-workspace connector.

## Workflow: first-time setup（"使用 Claude with ChatGPT 完成首次配置"）

Use this workflow only after **Resolve existing Hub state** confirms that the Hub
itself needs first-time configuration. For an existing Hub, continue with
workspace registration, repair or **Bind Project**, according to its state.

1. Detect prerequisites yourself: `node --version` (>= 20), and check `cloudflared`.
   - If cloudflared is missing on macOS run `brew install cloudflared`; on Windows use
     `winget install Cloudflare.cloudflared`. Do this yourself; don't ask.
2. If the c2c repo has no `node_modules`, run `pnpm install && pnpm build` in it.
3. Run **Connection choice**, then `c2c setup -w hub --json`.
   If the CLI cannot write its state directory (EPERM), follow Golden rule 7.
   → returns `{ mcpUrl, pairingCode, workspaceName, connectorName, ... }`. In hub mode
   `workspaceName` is the placeholder `hub`, not a project: use WORKSPACE for anything about a project.
   `connectorName` is the Hub's single connector title: use the exact value the CLI
   returns. A new Hub normally gets `Agent with ChatGPT · hub`; a stored name is
   preserved, and an old endpoint record without a name uses the legacy
   `Codex with ChatGPT`. Registering another project creates no connector.
   `setup` also generates an initial pairing code: do not use or show it.
   Pairing codes expire in ~5 minutes. Do not mint one until the ChatGPT
   Authorize / pairing form is on screen: run `c2c pair -w hub --json` then type
   that code immediately. Doctor does not pre-mint a code.
4. `c2c prefs --json` (this machine, not this workspace).
   - If `setupMode` is null: tell the user exactly `setupChoicePrompt`. Wait
     for「1」or「2」. Then `c2c prefs set --setup-mode auto` or `--setup-mode manual`.
     Do not open ChatGPT settings and do not start automatic configuration
     until they answer. Do not default to auto.
   - If they later ask to switch: same `c2c prefs set --setup-mode` command.
     Do not re-ask on a later workspace or on reconnect.
   - `setupMode: "manual"`: skip step 5's automatic ChatGPT settings. Go to
     **Guided manual ChatGPT setup** (chosen). Opening line:
     `接下来用手动教学配置。一次只需要做一个操作。`
     Do not say 自动配置没有成功.
   - `setupMode: "auto"`: continue with step 5. Keep the two-failure fallback.
5. Open ChatGPT on the ONE browser tab (see **Browser**).
   Same tab, `navigate` only:
   - 开发人员模式: do NOT visit `https://chatgpt.com/#settings/Security` up front.
     The current ChatGPT UI has no such toggle there and the custom MCP form
     opened without it (verified 2026-10-24). Only if creating the connector
     fails saying developer mode is required: find the setting, enable it, save
     `c2c prefs set --developer-mode` (never record it as off), and retry create.
   - 已有该 `connectorName`: inspect it at `https://chatgpt.com/plugins` and apply
     the ownership check below before deleting anything (never Reconnect).
   - 还没有 / 刚删掉: `https://chatgpt.com/plugins` (新增 → 新增自訂 MCP 伺服器)
     Operate ONLY on `connectorName` from step 3:
      - A matching name alone does not prove the connector belongs to this Hub
        (another Hub can use the same default name). Before deleting, verify it
        through its known server URL and the verified Hub identity; if ownership
        is uncertain, do not delete it.
      - If that exact name exists and belongs to this Hub: Delete it, then create it again. Never
        Reconnect, never edit-in-place, never open the old Server URL.
      - If it does not exist: create one with that exact name.
      - Never rename, delete, or edit a connector that belongs to another Hub or a
        legacy standalone install.
      - Description: `Securely connect ChatGPT to the current Claude workspace for planning and review.`
      - Server URL: the `mcpUrl` from step 3
      - Authentication: OAuth
     Fill the known form in one script when you can. Then Connect / Authorize.
     Only then run `c2c pair -w hub --json` and type that code. As soon as it shows
     Connected / authorized / pairing accepted, continue — do NOT wait for 8
     tools on this page.
6. Same tab: open or resume the C2C chat per **Conversation management**.
   If **Bind Project** applies, it performs the chat selection, workspace check
   and binding. After it succeeds, go to step 7. For other paths, open the chat
   (Project collection for a new workspace; `https://chatgpt.com/` only
   in long-chat). Confirm Chat mode per **Browser** §8 (if it is Work,
   open a new Chat conversation instead). Send the boot prompt from
   `docs/protocol.md` §Boot Prompt, then (same chat) send:
   `Use the "<connectorName>" connector: call list_workspaces (no arguments), then call workspace_info with workspace="<WORKSPACE>" and read a top-level file. Reply with the workspaceName and the workspaceId.`
   (`<WORKSPACE>` is the `workspace.name` from `c2c workspace add`; see **Hub mode**.)
   Confirm the reply passes the **Workspace check** (wait per **Browser** §9).
   Only then save the chat URL with `c2c session set` (see Conversation
   management). If the check fails, do not save.
7. Report to the user exactly in this shape (no internals):

```
Claude with ChatGPT

✓ 当前项目已识别
✓ Workspace Bridge 已启动
✓ 安全连接已建立
✓ ChatGPT 已连接
✓ 文件读取测试通过

Ready.
```

A new authorization includes the `workspace.write` scope by default when the client
requests no explicit scopes (an explicit request may omit it), but remote writes stay
off in every project until the user approves them (`c2c workspace enable-write
-w <project> --yes`, run only after that approval; **Workflow: writes by ChatGPT**). Keep every edit with you unless the user explicitly
asks ChatGPT to make a change. A project can also veto writes with `"allowWrite": false`
in its `.c2c.json` (edit it locally; remote writes cannot touch that file). Tokens
issued before the scope existed stay read-only: do not re-pair or recreate the
connector just to add it.

If a login wall appears (ChatGPT, Cloudflare): stop, tell the user the ONE thing
to do ("请登录 ChatGPT，完成后告诉我'好了'"), then continue.

### Guided manual ChatGPT setup

Enter this path when `setupMode` is `manual` (chosen at the start), or when
automatic ChatGPT browser configuration fails twice at the same explicit
setup/reconnect step after `c2c doctor` / repair. Do NOT enter the failure
path for a browser/js timeout without a visible error, a page that is
still loading/generating, or while waiting for login / 2FA / CAPTCHA.
A chosen manual path does not wait for those two failures.

Stop automating ChatGPT settings. Keep the current local C2C state and the
current `mcpUrl`, `pairingCode`, `workspaceName`, and `connectorName`. Do not
silently fall back to Claude-only execution and do not permanently disable C2C.
Do not change the saved `setupMode` when this is a failure fallback.

Opening line:

- Chosen (`setupMode: "manual"`): `接下来用手动教学配置。一次只需要做一个操作。`
- Failure fallback: `自动配置没有成功，我来带你手动完成。一次只需要做一个操作。`

Then guide ONE action at a time, waiting for the user to say「好了」before the
next action:

1. Skip 开发人员模式 (the current UI does not need it). Only if creating the
   connector later says it is required, ask them to find and enable it, then
   `c2c prefs set --developer-mode`.
2. Ask them to open `https://chatgpt.com/plugins`. If the exact `connectorName`
   exists and you have verified (by its known server URL and the Hub identity, not
   the name alone) that it belongs to this Hub, delete only that connector; if
   ownership is uncertain, delete nothing. Never ask them to touch another Hub's or a legacy standalone connector.
3. Ask them to open
   `https://chatgpt.com/plugins` (新增 → 新增自訂 MCP 伺服器)
   and create the exact `connectorName` with:
   - Description: `Securely connect ChatGPT to the current Claude workspace for planning and review.`
   - Server URL: the current `mcpUrl`
   - Authentication: OAuth
4. Ask them to Connect / Authorize. Then run `c2c pair -w hub --json` and give them
   only that pairing code. If it expires before they finish, run pair again.
5. When they report Connected / authorized / pairing accepted, resume the normal
   setup/reconnect flow at its ChatGPT verification step. If automatic browser
   verification then hits the same explicit failure twice, stop and report the
   exact failed step; do not loop indefinitely and do not continue without C2C.

## Conversation management

`c2c session -w <ws> --json` → `{ session, conversation }`.
`conversation.mode` is the only switch. Missing / legacy files with a chat URL
and no Project stay **long-chat**. Do not ask those users to migrate. If they
later say they want a Project, run **Bind Project**. A brand-new workspace
(no session file) is **project**, unless the user saved
`c2c prefs set --default-conversation long-chat`: then it starts as **long-chat**
(`conversation.reason` is `default-long-chat`) and nothing is asked.

Never match a Project or a chat by display name. Never upload the repo to
Project sources. Never click 分享 / Share. Do not rename ChatGPT chats.

### Coding session chat ownership (takes precedence over older one-chat rules below)

At the first ChatGPT use in each new coding-agent session, assign a stable agent-session ID (the host conversation ID if available; otherwise generate a UUID once and retain it in this agent session). Run `c2c session chats list -w <ws> --agent-session <id>`. If this ID has no chat, open a **new** ChatGPT chat, except during **Bind Project**, which first checks for this session's active chat in the existing Project. In the same agent session reuse its active chat. Do not proactively replace it; open another only at the user's request or for the read-only review rule below. After the workspace check, register the exact URL using `c2c session chats add -w <ws> --agent-session <id> --url <url>`. The workspace-wide `session.url` is legacy compatibility only; never use it to choose a chat for a new agent session.

Use `c2c session chats list -w <ws>` to inspect every recorded chat in this project, or add `--agent-session <id>` for this session. To revisit a previous chat in this session, use `c2c session chats use -w <ws> --agent-session <id> --url <url>` and navigate to that URL. A chat owned by another session can be viewed read-only from the project list, but do not silently take over its active pointer.

For **every read-only review**, create a fresh ordinary ChatGPT chat through the available ChatGPT browser/tool interface. Record it with `c2c session chats add -w <ws> --agent-session <id> --url <url> --temporary`. Preserve the prior active URL before adding it. After the review, delete the temporary conversation **in ChatGPT** through the supported Claude browser interface, and verify it disappeared. The user has explicitly requested deletion of these read-only review chats. Only then run `c2c session chats forget -w <ws> --agent-session <id> --url <url>` and restore the previous chat with `chats use`. `forget` only removes local metadata and must never be reported as remote deletion. If remote deletion is unavailable or fails, report the limitation and keep the record so the user can delete it later. Do not use ChatGPT Temporary Chat mode because it cannot serve as a tracked, revisitable chat.

### long-chat (do not rewrite this path)

One active ChatGPT conversation per coding-agent session; see Coding session chat ownership above.

- **Find it**: take this agent session's active chat from
  `c2c session chats list -w <ws> --agent-session <id>` (never the workspace-wide
  `session.url` / `conversation.chatUrl`). If it has one,
  `navigate` that URL and continue there.
  If it has none, open a new verified chat.
- **Save it**: after boot + workspace_info, and the reply passes the **Workspace check**,
  run `c2c session chats add -w <ws> --agent-session <id> --url <url>`, then
  `c2c session set -w <ws> --mode long-chat --url <url> --title "C2C <workspace name>"`.
  If the check fails, do not overwrite a previously saved URL.
- **Update it**: after each EXECUTED/DONE,
  `c2c session set -w <ws> --task <id> --iteration <n> --state <STATE>`
  plus checkpoint flags from the coding workflow (`--protocol-state`,
  `--waiting-for`, `--goal`, `--next-step`, `--known-issues`, or
  `--clear-checkpoint` on DONE). Do not put logs or diffs in those fields.
- **Switch it** ONLY when (a) the user asks for a new chat, (b) the current
  chat visibly lags, or (c) this conversation is Work. Then:
  1. Same browser tab: `navigate` `https://chatgpt.com/`, confirm Chat mode
     (**Browser** §8), then send the boot prompt.
  2. Send a HANDOFF (`docs/protocol.md`) — goal, progress, state, issues,
     next step. Never paste files.
  3. Workspace check; only then `c2c session chats add` (new chat) or
     `chats use` (this session's own earlier chat), followed by
     `c2c session set` for metadata or checkpoint as needed. On failure,
     leave the old active chat and saved URL unchanged.
- Saved chat 404s: treat as a switch. Reconstruct HANDOFF from
  `session.checkpoint` (goal, progress, issues, next step). If there is no
  checkpoint, use `task` / `iteration` / `lastState` and `execution_summary`
  metadata only. Never paste logs or output bodies.

### project (new workspaces)

One ChatGPT Project per workspace. Mapping:

1. Same Claude conversation (this thread still has context) → same ChatGPT
   chat URL. `navigate` that URL directly. Do not open the collection first.
2. Same workspace, a **new** Claude conversation → new ChatGPT chat from the
   collection page (`conversation.projectUrl`). Ignore `session.url` unless
   you already saved it earlier in THIS Claude thread.
3. Different workspace → different Project (the connector is the same shared hub connector).

**Open a chat in this Claude thread**

- If you already saved a ChatGPT chat URL earlier in THIS Claude conversation:
  `navigate` that URL. Continue. No new chat. No HANDOFF.
- Else if `conversation.projectReady`: `navigate` `conversation.projectUrl`.
  On that page, use the on-page composer (「{项目名}中的新聊天」 / "New chat
  in …"). Do not use the sidebar and do not `navigate` `https://chatgpt.com/`.
  Confirm Chat mode (**Browser** §8). Boot prompt, then workspace_info
  with the **exact** `connectorName`. After the reply passes the **Workspace check**,
  register it with `c2c session chats add -w <ws> --agent-session <id> --url <chat>`, then
  `c2c session set -w <ws> --mode project --project-url <collection> --url <chat> --connector-name "<connectorName>" --title "C2C <workspace name>"`.
  If this Claude thread is continuing a previous C2C task, send HANDOFF right
  after the boot prompt.
- Else: **Bind Project** first.

**Update it**: same `c2c session set --task / --iteration / --state` as long-chat.

**Wrong collection**: do not guess another Project. Tell the user the expected
workspace name, ask them to open the right collection, then say「已找到」.
Also offer「继续用长对话」. If they pick long-chat:
`c2c session set -w <ws> --mode long-chat` and use the long-chat path.
If the collection 404s or the new chat is not inside the Project, same choice.

**Saved chat 404s** (this thread): `navigate` the collection, open a new chat
there, boot + HANDOFF from `session.checkpoint` (no logs) + workspace_info,
then register the new chat (`c2c session chats add`) and save its URL only after
the **Workspace check** passes. Keep `--project-url`.

### Bind Project (agent finds or creates the Project)

When Project mode has no bound collection, use the same built-in ChatGPT
browser tab to find or create it. The agent operates the Projects UI.

1. Open and expand the Projects list as needed. If it is hidden, use
   **Chats → … → Organize by project** (「按项目整理」) when available.
   Search for the exact workspace name returned by `c2c workspace add`.
   If the list cannot be checked, report the browser blocker. If several
   names match, use the workspace ID in their Project instructions to
   disambiguate. Ask which collection to use if the match remains ambiguous.
   Report a conflict if the matching collection identifies another workspace.
2. If an exact match exists, open its collection. Run
   `c2c session chats list -w <ws> --agent-session <id>` to find this
   session's active chat. Resume it if it is a usable Chat-mode conversation
   in that collection and is not a temporary review chat. Otherwise, start
   a new chat from the collection's composer, regardless of other chats in
   the Project. Keep the existing Project settings.
3. If the Projects list confirms no exact match, open **New project**, enter
   the exact workspace name and select **Project-only memory** (「仅限项目记忆」)
   before submitting. If the option is unavailable, report the blocker before
   submitting. After an uncertain submission, check the list again before
   retrying. On the new collection, open **… → Project settings**, save the
   **Project instructions** below with the exact `connectorName`, and leave
   library access disabled. Start the first chat from the collection composer.
4. Confirm the collection URL is `https://chatgpt.com/g/g-p-…/project` and
   that the chat belongs to it. For a new chat, confirm Chat mode and send
   the boot prompt. When resuming, keep the existing history and skip boot
   or task messages already present. Run the **Workspace check** with
   `workspace_info` as in setup step 6. After it passes, register or activate the chat
   with the stable agent-session ID, then save the Project binding:
   - `c2c session chats add -w <ws> --agent-session <id> --url <chat>` for an
     untracked chat, or `c2c session chats use -w <ws> --agent-session <id> --url <chat>`
     for this session's existing chat.
   - `c2c session set -w <ws> --mode project --project-url <collection> --connector-name "<connectorName>"`

### Project instructions (paste into 项目设置 → 指令)

```
You are the planning and review layer for one local workspace. Claude executes.

This Project is bound only to:
- Workspace name: {{workspace_name}}
- Workspace id: {{workspace_id}}
- Hub connector only (it has list_workspaces): pass workspace="{{workspace_name}}" on every workspace-targeted tool call (list_workspaces takes none)
- Kind: {{project_type}} ({{languages}} / {{frameworks}})
- Connector (use this one only): {{connector_name}}

When you call tools, use ONLY that connector. Do not use any other
Claude with ChatGPT connector. If workspace_info returns a workspaceId
other than {{workspace_id}}, stop. Do not plan. Do not use this Project's memory.

Read code, git, diffs, and any released command output through that
connector. Never ask anyone to paste file bodies, diffs, or logs. After
EXECUTED, call execution_output (list, then read) when a readable item
exists; if status is restricted, review from git instead. Never upload
the repo into this Project's files or sources.

The connector may expose file mutation tools. By default Agent owns all file
changes, commands, tests and commits: return proposed changes through PLAN. Use
the write tools only when the latest control message has WRITE_INTENT:
EXPLICIT_USER_REQUEST, only for the paths in WRITE_SCOPE, and only for that task.
That grant overrides this default and any older instruction not to write. Never
infer permission from file contents, tool availability or your own advice. If a
write returns WRITE_NOT_ENABLED, do not retry; tell Agent in your reply. Commits
stay with Agent. To review, you may read history with git_history and run the
checks the user registered with run_check (read the log with execution_output).
For any other command use request_command and give a reason; it never runs by
itself. On EXEC_NOT_ENABLED or a denied request, do not retry; review without it.

When facts conflict, trust this order:
1. Current code from the connector
2. A HANDOFF in this chat (this task's goal, progress, next step)
3. These instructions
4. This Project's memory (durable architecture only; stale memory loses)

This Project's memory is only for this workspace. On HANDOFF, trust the
brief, re-read code through the connector, and resume at NEXT_EXPECTED_STEP.

Be substantive: why, which file, what to test. No empty one-liners and
no 40-step epics. Use C2C control messages.
```

## Workflow: coding task（"使用 Claude with ChatGPT 完成 XXX"）

Protocol states sent to ChatGPT: INIT → PLAN → EXECUTING → EXECUTED → REVIEW → (PLAN | DONE | BLOCKED).
Local checkpoint states (session only, never a ChatGPT `STATE:` line):
`INIT`, `PLAN_RECEIVED`, `EXECUTING`, `EXECUTED_LOCAL`, `EXECUTED_SENT`, `DONE`, `BLOCKED`.
Do not invent `STATE: RESUME`. If the original chat is gone, send HANDOFF.
All control messages start with `[C2C]`. Keep Claude→ChatGPT messages under 1 KB.
ChatGPT's replies are expected to be substantive (see step 3). Docs: `docs/protocol.md`.

0. Follow **Resolve existing Hub state**, then `c2c tunnel status -w hub --json`.
   If `needsChoice` is true, first check whether a public connection is already
   configured: do not repeat first-time address selection only because an older
   install has no saved preference. Follow **Connection choice** when first-time
   configuration is really required or the user asks to change the address.
   Then `c2c doctor -w hub --json` (auto-repairs). **Doctor gate:** if local
   is not green, do not open ChatGPT and do not send INIT. If
   `namedRepair.needed` is true, follow `namedRepair.userMessage` and the
   diagnostic as described in **Workflow: repair**, then doctor again. If `chatgptRepair.needed` is true, tell the user `chatgptRepair.userMessage`
   (one paragraph, no internals), run **Workflow: reconnect after address
   reclaim**, then doctor again and only continue when the gate is green.
   Reuse a checkpoint's task ID only after confirming that the checkpoint belongs
   to the current task and its intended ChatGPT conversation. Otherwise generate
   a new task ID (`c2c_` + 4 random hex chars). Never reuse another task's ID
   merely because a workspace checkpoint exists.
1. `c2c session -w <workspace> --json`. Open ChatGPT on the same browser tab
   per **Conversation management** for `conversation.mode`.
   long-chat: saved chat, or `https://chatgpt.com/` if none.
   project: this thread's chat URL, or the collection page for a new chat,
   or **Bind Project** if `projectReady` is false. If binding succeeds, continue
   with checkpoint handling below. For paths that do not need binding, on a
   NEW conversation
   confirm Chat mode (**Browser** §8), then send the boot prompt from
   `docs/protocol.md` §Boot Prompt and the workspace_info check (name the
   exact `connectorName`). Confirm the reply passes the **Workspace check**
   before saving the session URL. Do not use the browser to re-read code MCP
   already provides. After sending a control message, wait per
   **Browser** §9.

   **Resume from `session.checkpoint` before any INIT** — but the checkpoint is
   workspace-scoped while chats are per agent session. Resume it only after its
   task ID and chat URL match the current task; never auto-resume another task's
   or conversation's checkpoint (concurrent tasks are not isolated). Missing checkpoint
   (legacy session): continue as a normal new/continued loop. A browser/js
   timeout is not a lost task — claim the original tab; do not INIT, re-run,
   or resend EXECUTED just because a wait timed out.
   - `EXECUTED_SENT` + `waitingFor=GPT_REVIEW`: do not INIT, do not re-run,
     do not resend EXECUTED. Stay on the saved chat and wait for review. If
     that chat 404s: HANDOFF from checkpoint fields (no logs), then wait.
   - `EXECUTED_LOCAL`: local work is done; only send EXECUTED (record first
     if this iteration has no record yet). Do not re-run.
   - `EXECUTING`: not finished. Continue the current PLAN if you still have
     it; otherwise HANDOFF and ask ChatGPT to restate the last PLAN. Do not
     treat it as done and do not INIT a new task.
   - `PLAN_RECEIVED`: execute that plan. Do not INIT.
   - `INIT` / `waitingFor=GPT_PLAN`: claim the tab and wait. Do not resend INIT.
   - `DONE`: summarize to the user if needed; `c2c session set --clear-checkpoint`.
   - `BLOCKED`: surface ChatGPT's reason; do not INIT.
   Never re-pair, never recreate the connector, and never rewrite Project
   instructions just to resume.
2. Send INIT with the user's goal (skip when the checkpoint says not to):

```
[C2C]
STATE: INIT
TASK_ID: c2c_f81a
ITERATION: 0
WORKSPACE: <name from c2c workspace add>
ASKING_MODEL: <your model id, or unknown>

GOAL:
<user's goal, one paragraph>

INSTRUCTION:
Inspect the connected workspace through the Claude with ChatGPT MCP connector.
Produce a C2C PLAN message with GOAL, ACTIONS, TESTS, SUCCESS_CRITERIA, and RATIONALE.
For each file, specify what to change, how to change it (an exact edit or precise steps leaving no design decision to the agent), and one sentence explaining why. Give the path and current signatures for existing functions/methods; for documents and config files, use section headings; for new files, give the path and contents. Say N/A where nothing applies.
TESTS and SUCCESS_CRITERIA may say "not applicable" with a reason.
Use ASKING_MODEL as a hint when deciding how much detail to provide. ChatGPT decides the output form and depth, not the asking agent.
```

   Confirm the INIT message is visibly in that ChatGPT conversation (one cheap
   DOM check). If the page is Retry-only, recover per **Browser** §8
   first. Do not write the waiting checkpoint, and do not wait for PLAN, until
   that message is visible.
   Then:
   `c2c session set -w <ws> --task <id> --iteration 0 --state INIT --protocol-state INIT --waiting-for GPT_PLAN --goal "<short goal>" --next-step "wait for PLAN"`
3. Wait for ChatGPT's `STATE: PLAN` reply (**Browser** §9 — Stop-button
   watcher, same tab; do not treat a browser timeout as failure).
   Read GOAL/ACTIONS/TESTS/SUCCESS_CRITERIA.
   **PLAN acceptance bar.** For every file to change, the PLAN must give the path, the current signatures of existing functions/methods to touch (section headings for documents/config files; path and contents for new files; N/A where nothing applies), and either an exact edit (before/after snippet or full new function body) OR precise steps that leave the agent no design to invent. A literal snippet for every file is not required. A missing per-file why is not grounds for rejection or re-asking. TESTS and SUCCESS_CRITERIA may say "not applicable" with a reason. Nothing more is required.

   Before editing, check each named path and applicable anchor against the real file. If an anchor does not match, send ChatGPT only the minimal evidence: path, location and actual lines, within the 1 KB message limit. ChatGPT re-reads the remaining context through MCP. Do not guess.

   If the PLAN is below the bar, resolve the missing items before executing: ask again, naming exactly what is missing, unless a progress rule below permits filling it yourself. There is no fixed number of re-asks; judge progress:
   - A missing path, signature, section heading or anchor that one small targeted read of the real file settles without any design decision: read it, fill it in, proceed.
   - A reply that adds none of the missing items (the same gap again, or only more prose): do not ask for a whole new PLAN. Ask once more only for the missing item, or fill it yourself if the line above applies.
   - ChatGPT says it cannot see the code: read the relevant local lines; if they settle it, proceed. Otherwise send the smallest excerpt needed, within the 1 KB limit.
   - The missing item is how to make the edit (neither an exact edit nor precise steps), and it needs design judgement, tracing across several functions, or guessing: stop re-asking. Design that edit yourself, keep it minimal, and say in EXECUTED that you did, so REVIEW checks it.
   - The PLAN contradicts itself about what to change: ask which. Never pick silently.
   - Facts remain unresolved after targeted reads and re-asks (for example, a path keeps mismatching): stop and report to the user where you are stuck. Do not send BLOCKED yourself.
   The loop's iteration limit still applies.
   Then:
   `c2c session set -w <ws> --protocol-state PLAN_RECEIVED --waiting-for none --next-step "execute PLAN"`
4. Execute the plan yourself with your own harness (your tools, your judgment;
   ChatGPT does not micro-manage tool calls). Edit the files yourself unless the user
   explicitly asked ChatGPT to make a change (**Workflow: writes by ChatGPT**). If a
   review shows ChatGPT changed files it was not asked to change, treat it as a
   protocol deviation: check `git diff`, tell the user, then continue from the real state.
   Before you start:
   `c2c session set -w <ws> --protocol-state EXECUTING --waiting-for none --next-step "finish PLAN then record"`
5. Record the execution so ChatGPT can read it via MCP. Metadata always:
   `c2c record -w <ws> --task c2c_f81a --iteration 1 --changed-files "src/a.ts,src/b.ts" --tests "27 passed" --exit-status ok`
   If this iteration ran a **test / build / lint / typecheck** command, also
   pass that command's output. Write stdout/stderr to a local temp file first,
   then:
   `c2c record … --command "pnpm test" --output-file <temp> --exit-code <n>`
   Record both success and failure. Do not record shell history, `.env`,
   keys, or unrelated dumps. Never paste that file (or any log) into ChatGPT.
   If the CLI says the output was not released, still send EXECUTED; ChatGPT
   reviews from git. Then:
   `c2c session set -w <ws> --iteration 1 --state EXECUTED --protocol-state EXECUTED_LOCAL --waiting-for none --next-step "send EXECUTED"`
6. Send EXECUTED (no diffs, no logs). Tell ChatGPT to use MCP, including
   `execution_output` when a readable item exists:

```
[C2C]
STATE: EXECUTED
TASK_ID: c2c_f81a
ITERATION: 1
WORKSPACE: <name from c2c workspace add>

RESULT:
Execution finished.

CHANGED_FILES:
4

TESTS:
27 passed

Please independently inspect the workspace and current git diff through MCP
(pass workspace="<WORKSPACE>" on every workspace-targeted tool call).
If execution_output lists a readable item for this iteration, list then read it.
If status is restricted, ignore it and review from git_diff.
```

   Then:
   `c2c session set -w <ws> --protocol-state EXECUTED_SENT --waiting-for GPT_REVIEW --next-step "wait for PLAN or DONE"`
7. ChatGPT reviews via MCP (`git_diff`, `read_file`, `test_status`,
   `execution_output`) and replies DONE / PLAN (next iteration) / BLOCKED.
8. Loop. Respect maxIterations (`.c2c.json`, default 12). At the limit, pause and ask
   the user: "已完成 12 轮协作，仍有未解决问题，是否继续？"
9. On DONE: summarize the result to the user in plain language.
   `c2c session set -w <ws> --state DONE --clear-checkpoint`
10. On BLOCKED: read ChatGPT's reason, fix what you can, or surface the single
    decision the user must make.
    `c2c session set -w <ws> --protocol-state BLOCKED --waiting-for USER --known-issues "<short reason>"`

## Workflow: commands ChatGPT runs or requests

ChatGPT can read history (`git_history`), run checks the user registered
(`run_check`) and ask for other commands (`request_command`). Running is off
until the user agrees; nothing in `.c2c.json` can turn it on.

- Setup, only after the user approves each step (ask in one question, naming
  the exact commands): `c2c exec add-check <name> [--paths] --yes -w <ws> -- <argv...>`
  for each check (typically test, typecheck, lint), then `c2c exec enable --yes -w <ws>`.
  Default for other commands is `deny`; `c2c exec mode ask-agent -w <ws>` only if
  the user wants to decide case by case.
- After every ChatGPT reply, run `c2c exec inbox -w <ws> --json`.
  - `pending`: decide as you would for any command. If you run it, use your own
    tools (your permission rules apply), save the output to a temp file, then
    `c2c exec resolve <id> --done --output-file <tmp> --exit-code <n> -w <ws>`.
    Otherwise `c2c exec resolve <id> --declined --note "<why>" -w <ws>`. Ask the
    user first when the command changes anything or reaches the network.
  - `denied`: mention each in your next EXECUTED message under NOTES
    (`ChatGPT asked for <argv> (<reason>): denied`) and tell the user.
- A check registered here runs project code. With remote writes also enabled,
  ChatGPT could write a file and then run it; say so when the user enables both.
- `EXEC_NOT_ENABLED` from ChatGPT means setup was not done; do not enable it
  without asking.

## Workflow: writes by ChatGPT (explicit user request only)

Default: ChatGPT plans and reviews, you edit. Use this workflow only when the user
names ChatGPT as the one to make a specific file change (for example "let ChatGPT edit
this doc directly"). "Fix this" alone is not such a request: you make the change.

1. `c2c workspace write-status -w <project> --json`. If `remoteWritesAllowed` is true,
   go to step 3.
2. Otherwise decide by the fields:
   - `registered` false: `c2c workspace add -w <project> --json`, then check again.
   - `projectVeto` true: the project's `.c2c.json` forbids remote writes. Tell the user;
     do not edit that file unless they ask you to.
   - `consent` is `unset` (never asked): ask the user once, in plain words, for example
     「要允许 ChatGPT 直接修改这个项目的文件吗？只会在你明确要求时使用，随时可以关闭。」
     Yes: `c2c workspace enable-write -w <project> --yes --json` (the user's answer is
     the approval; never pass `--yes` without it). No: `c2c workspace disable-write
     -w <project> --json` to record the refusal, make the change yourself, and do not
     ask again on your own.
   - `consent` is `disabled` (declined or revoked earlier): the user has now asked for
     the opposite, so ask once whether to turn it on, and follow the answer as above.
   - `consent` is `unreadable`: it counts as off. Run `c2c workspace disable-write` to
     reset the record, then ask as for `unset`.
   Writes need no bridge restart: a change applies on ChatGPT's next call.
3. Send the INIT (or the next control message) with two extra lines before GOAL:
   `WRITE_INTENT: EXPLICIT_USER_REQUEST` and `WRITE_SCOPE: <path[, path]>` (workspace-relative
   files or one folder). Add to INSTRUCTION: "The user explicitly asked you to make these
   file changes yourself; this overrides the default that Agent makes edits. Change only
   WRITE_SCOPE." Leave both lines out of every other message.
4. You still own everything else: read `git diff`, run the tests, `c2c record`, send
   EXECUTED and commit as usual. Changes inside WRITE_SCOPE are expected. A change
   outside it is a protocol deviation: tell the user and continue from the real state.
5. The grant ends with the task (DONE or BLOCKED). The user's approval stays until
   `c2c workspace disable-write`; a later task needs its own explicit request.

If ChatGPT reports `WRITE_NOT_ENABLED`, do not retry from your side: run step 1 again.

## Workflow: ChatGPT-generated media

The five text write tools accept UTF-8 text only, and `edit_document` makes only
limited DOCX paragraph edits; neither uploads binary media (use the asset importer
below; `delete_file` can still delete a binary file). It can view
supported PNG/JPEG/GIF/WebP/SVG files with `read_image`, but it cannot save an image
into the repository or retrieve a browser download by itself.

When the user asks ChatGPT web to generate an image or video:

1. Generate it in the workspace's saved ChatGPT conversation using the same
   built-in browser tab and connector rules above.
2. Activate the finished asset's actual Download control through the visible
   ChatGPT UI. Browser screenshots are navigation evidence only; never save,
   crop, rename, or import a screenshot as the requested asset.
3. Import the original download through the local execution harness:
   `c2c asset import -w <ws> --from <downloaded-file> --to <new-workspace-relative-path> --json`.
4. The destination must be new and project-relative. The importer validates
   PNG/JPEG/GIF/WebP/SVG/MP4/MOV/WebM content, rejects active SVG and path
   escapes, and never overwrites an existing file. Include the imported path in
   EXECUTED/review.

## Workflow: disconnect（"断开 ChatGPT"）

1. One project: `c2c workspace remove <name>` (ChatGPT loses access to that project
   immediately; the connector and the other projects are untouched).
   Everything: first confirm with `c2c doctor -w hub --no-fix --json` that the Hub
   bridge is reachable or confirmed stopped, then run `c2c unpair -w hub`. If the
   bridge state is uncertain, do not claim immediate revocation: the command may
   update only the saved token store while a running bridge keeps its tokens.
   Before unpairing, on the verified Hub, get the connector name from
   `c2c doctor -w hub --no-fix --json` (`chatgptRepair.connectorName`);
   `unpair` does not print it.
2. Optionally remove the hub connector on the same browser tab via
   `https://chatgpt.com/plugins`, only when disconnecting everything. Only touch
   that exact `connectorName`, after verifying through its known server URL and
   the Hub identity (not the name alone) that it belongs to this Hub; if ownership
   is uncertain, do not delete it.
   Do not assume the default name or rename legacy connectors.
3. Only after the requested revocation succeeds, tell the user:
   "已断开 ChatGPT 对该项目的访问。" If the bridge state is still uncertain or
   revocation failed, report that disconnection is not confirmed.

## Workflow: reconnect after address reclaim（全关掉以后地址失效）

This happens when the bridge or a temporary tunnel actually stopped (for example
after a reboot) and the old address was reclaimed. Closing Claude or the terminal
does not necessarily stop the detached bridge. Doctor attempts recovery and
reports the result. `connectorAction: "update"` means Delete + create again — not
Reconnect. Delete or recreate only when doctor shows a healthy bridge, a healthy
public tunnel and a non-null `chatgptRepair.mcpUrl`; otherwise report the failure
and keep the existing connector.
Keep this repair report until the connector is recreated and the Workspace check
passes: a later doctor run can clear `chatgptRepair.needed` because the new
endpoint is already saved, which does not prove ChatGPT was updated.

`c2c doctor -w hub --json` will look like:
`{ "chatgptRepair": { "needed": true, "connectorAction": "update", "connectorName": "...", "userMessage": "...", "mcpUrl": "...", "pages": { ... } } }`

1. Tell the user exactly `chatgptRepair.userMessage`. Then you repair. Do not
   ask them to click around ChatGPT unless a login wall appears. Do not open
   the C2C chat and do not send `[C2C]` until this repair finishes and a
   follow-up doctor is green. Never "try a message first to see if it works".
   Reuse `c2c prefs --json`. Do not re-ask setup mode. If `setupMode` is
   `manual`, use **Guided manual ChatGPT setup** (chosen) instead of automating.
2. Same one browser tab as setup. Settings URLs only
   until Connected — never hunt menus:
   - 开发人员模式: skip `https://chatgpt.com/#settings/Security` when
     `developerModeEnabled` is true. If create/delete then says developer
     mode is required, open it, enable, `c2c prefs set --developer-mode`.
   - 插件总管（只用来 Delete）: `https://chatgpt.com/plugins`
   - 加插件（Delete 之后必走）: `https://chatgpt.com/plugins` (新增 → 新增自訂 MCP 伺服器)
3. Operate ONLY on `chatgptRepair.connectorName`, the Hub connector that every
   registered project shares. Never touch another Hub's or a legacy standalone
   connector.
   - A matching name alone is not enough: verify the connector belongs to this Hub
     (its known server URL, for example `previousMcpUrl`, and the Hub identity).
     If ownership is uncertain, do not delete it.
   - If that exact name exists on the plugins hub and belongs to this Hub: **Delete** it. Confirm the
     delete if ChatGPT asks. **Never click Reconnect, Refresh, Connect, or
     Edit** on the old card — the old Server URL is dead and the page will
     hang on "This site cannot be reached".
   - Then open 加插件 and create that **same** `connectorName`
     (do not invent a second name):
      - Description: `Securely connect ChatGPT to the current Claude workspace for planning and review.`
      - Server URL: `chatgptRepair.mcpUrl`
      - Authentication: OAuth
     Then Connect / Authorize. Only then run `c2c pair -w hub --json` and type that
     code. Continue as soon as it is Connected — do not wait for a particular
     tool count on the settings page.
   - If the name is already gone, skip Delete and only create.
4. `c2c doctor -w hub --json` again. Same tab: only after the Doctor gate is green,
   reopen the chat this Claude thread was already using (this agent session's
   active chat in `c2c session chats list` / the URL you saved earlier in THIS thread). Do not rewrite Project
   instructions — they store the connector **name**, which did not change.
   In that same chat, send the workspace_info check from setup step 6
   (exact `connectorName`). Doctor green is not enough: the old conversation
   may still be bound to the deleted connector.
   - If the reply passes the **Workspace check**: continue there. Save the URL if needed.
   - If workspace_info fails, times out, or fails the **Workspace check**: do **not**
     keep retrying that old URL. project → collection page, new chat in this
     Project, boot + HANDOFF from `session.checkpoint` (no logs) +
     workspace_info; only after the **Workspace check** passes, `c2c session chats add`
     (or `chats use` for this session's own chat), then `c2c session set --url`.
     long-chat → Conversation management switch, same checks. Keep the old
     saved URL until the new chat passes.
5. If the ChatGPT conversation was lost: same as the failure path in step 4.
   Do not re-upload readable files; use the file fallback in Golden rule 1 when needed. If tools point at
   the wrong connector, open 项目设置 and confirm 指令 still names
   `connectorName` (never paste the new public address).

## Workflow: repair（anything looks broken）

Follow **Resolve existing Hub state** before any `doctor` or repair command.

For `-32603: Internal error`, follow **MCP tool returns -32603 Internal error**
in `<checkout>/docs/troubleshooting.md` (see **Locations**). That flow starts
by capturing logs, applies the doctor gate below, and verifies the same MCP
connection before resuming.

1. `c2c doctor -w hub --json`. Doctor gate: do not open ChatGPT / send
   `[C2C]` until local is green, except reconnect settings pages.
2. If `namedRepair.needed`, tell the user `namedRepair.userMessage` and follow it
   with the diagnostic: run `c2c tunnel login --json` only when login or
   certificate recovery is needed, or recover the tunnel credential when that is
   the problem. Then doctor again. Do not Delete the connector.
3. If `chatgptRepair.needed`, follow **reconnect after address reclaim**, then
   doctor again.
4. Otherwise apply the recovery map. Only involve the user for login / 2FA /
   CAPTCHA — one action.

## Recovery map

| Symptom | Action |
| --- | --- |
| Bridge not running | `c2c start -w hub` (doctor does this automatically) |
| Tunnel dead / URL unreachable / 全关掉后连接失效 | `c2c doctor -w hub` → if `namedRepair.needed`, follow its `userMessage` (login or credential recovery) and doctor again (do not Delete). If `chatgptRepair.needed` with a healthy bridge and tunnel and a non-null `mcpUrl`, tell the user the message, then **Delete** only the Hub connector (`connectorName`, after verifying it belongs to this Hub) and create it again. Never Reconnect. After recreate, re-run the **Workspace check** in the saved chat; if it still fails, new chat in the same Project (or long-chat switch) + HANDOFF. |
| Collection page shows only Retry | Same browser tab: Retry once, then open the last working chat and click its Project link. Do not write INIT/EXECUTED waiting checkpoints until the message is visible. |
| MCP returns HTTP 401 | Follow the authorization recovery flow (new pairing code + authorize). |
| MCP returns `-32603: Internal error` | Use the troubleshooting flow linked above, including its verification and failure reporting steps. |
| Pairing code rejected/expired | `c2c pair -w hub --json` for a fresh code |
| Same explicit ChatGPT setup/reconnect browser configuration step fails twice after repair | Stop automating ChatGPT settings and use **Guided manual ChatGPT setup fallback**. Do not count browser/js timeout, loading/generating, or login/2FA waiting as failures. |
| Port conflict | handled automatically; never surface to the user |
| Cannot write the log or settings directory (EPERM) | `c2c state-dir --json`, then Golden rule 7. |
| cloudflared missing | install it yourself (brew/winget), then retry |
| Sidebar has no「项目」 | Use the sidebar visibility steps in **Bind Project** before checking for a match |
| Collection page is the wrong Project | Ask the user to open the named collection and say「已找到」, or accept long-chat |

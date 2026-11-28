# Troubleshooting

Server-side commands in this guide target the shared Hub connector and require
`-w hub`. If you intentionally use a standalone single-workspace bridge, use
`-w <workspace>` instead for server-side commands.

For an MCP tool error `-32603: Internal error`, [capture the error and logs
first](#mcp-tool-returns--32603-internal-error). For other symptoms, first
identify the intended state directory (see **State directory selection**), then
start with:

```
c2c doctor -w hub --json
```

It checks Node, workspace, bridge, MCP, OAuth and tunnel — and repairs what it
can without asking: it can start a stopped bridge and restore a previously
configured public connection. It does not replace first-time setup, and may
report a healthy local-only state.

For every doctor run in this guide, keep any pending connector repair report
until the connector is recreated and the Workspace check succeeds. A later
`chatgptRepair.needed: false` does not cancel an unfinished repair.

## Common situations

### MCP tool returns -32603 Internal error

1. Record the failure time and time zone, connector name, tool name, and exact
   error. For example, `list_workspaces` can fail before a workspace is selected.
2. Identify the intended state directory with the checks in **State directory
   selection**, and only then confirm it with `c2c state-dir --json`. If it points
   to a new sandbox directory and both logs and the workspace registry are
   unexpectedly empty, locate the existing Hub state directory and use it for
   the remaining commands (see the Windows case below). Capture recent bridge
   logs, then run the hub diagnostic. If `c2c` is not on
   `PATH`, use `node "<checkout>/bin/c2c.js"` from the checkout in the Skill's
   **Locations** section in place of `c2c`.

   ```sh
   c2c logs -w hub
   c2c doctor -w hub --json
   ```

   Correlate the logs with the failure time. Read `report`, `repairs`,
   `namedRepair`, and `chatgptRepair` from doctor output even if it exits nonzero.
   When sharing diagnostics, include only relevant excerpts with secrets removed.
3. Use the observed result to choose the next action.

   | Observation | Action |
   | --- | --- |
   | `namedRepair.needed` is true | Follow `namedRepair.userMessage` and the diagnostic (log in to Cloudflare only when login or certificate recovery is needed; recover the tunnel credential when that is the problem), then rerun doctor and check the result. |
   | `chatgptRepair.needed` is true | Follow **reconnect after address reclaim** in the Skill for the reported connector, then rerun doctor. |
   | Bridge health is uncertain | If the cause is a Windows `probe_permission_denied`, `EACCES`/`EPERM` or a sandboxed `pid_unknown`, request approval and run `c2c doctor -w hub --no-fix --json` once outside the sandbox with the same `C2C_STATE_DIR`. Otherwise wait briefly and rerun doctor once. Keep the connector and bridge configuration in place, and do not start another bridge, while the state is uncertain. |
   | A local check still fails after doctor's repairs | Use the failed check and matching log entry to choose the corresponding recovery step. If the evidence is insufficient, report which check failed and what evidence is missing. |
   | Local checks pass and neither repair flag is set | Use the same connector and connection/account for one MCP verification attempt. Keep the existing configuration if the error persists. |

4. Verify through MCP once the doctor gate is green. Call `list_workspaces`,
   then call `workspace_info` for the returned target and compare its
   `workspaceId` with the project's registered ID. If another read-only tool
   originally failed, retry it once after the workspace check passes. Resume
   the pending workflow only after these checks pass. If verification fails,
   report the failing step, exact error, matching log evidence or its absence,
   and actions already taken.

#### Verified case on Codex for Windows (2026-11-15)

Both Codex Hub connections returned `-32603: Internal error` on
`list_workspaces`. The CLI initially resolved its state directory inside the
Codex app sandbox, where it found no bridge logs or registered workspaces.
The existing Hub state was under `Documents/Codex/c2c-state`. With that
directory selected, doctor reported that the bridge and named tunnel were down.

In PowerShell, use the existing Hub directory for this command session.
Replace the example state path if your Hub uses a different directory.

```powershell
$env:C2C_STATE_DIR = Join-Path $env:USERPROFILE 'Documents/Codex/c2c-state'
c2c state-dir --json
c2c workspace list --json
c2c logs -w hub
```

Confirm the registry belongs to the intended Hub. If the target project is
missing, run `c2c workspace add -w '<project root>' --json` and retain the
returned workspace ID. Then run `c2c doctor -w hub --json` with the same
`C2C_STATE_DIR`.

In this case, the sandboxed doctor timed out after 20 seconds even though the
bridge log showed it had started listening. Rerunning doctor outside the
Codex network sandbox, with approval and the same state directory, restored
the bridge and the existing named tunnel. Both repair flags cleared, so the
existing connector and authorization were reused. Both connections then passed
`list_workspaces` and `workspace_info` with an ID matching the registration.

#### State directory selection

A nonempty `C2C_STATE_DIR` overrides everything. On Windows, when the Codex app
sandbox path is recognized, current and legacy folder names are checked under
both the sandbox and your own `AppData\Local`. A single candidate with
registered workspaces is selected automatically; several candidates, or an
unreadable or invalid registry, need an explicit choice. Otherwise the current
name takes precedence over legacy ones. While comparing candidates use only
`c2c workspace list --json` and `c2c prefs --json`: `c2c state-dir` and
`c2c tunnel status -w hub` can create files in the directory they inspect.

### "Bridge 未运行"
`c2c start -w hub` (or let doctor do it). Bridge logs:
`c2c logs -w hub`, or verbose: `c2c logs -w hub --verbose`.

If doctor says the bridge state is **uncertain** (无法确认), do not start a
second bridge and do not Delete the ChatGPT connector. Wait and run doctor
again. The local process may still be running.

### Codex Web GPT launcher or model catalog is missing

This repository installs the Codex Skill and the C2C Bridge. It does **not**
ship the separate `Codex Web GPT` desktop launcher or the native Codex model
catalog UI. If that launcher says **Install into Codex / 安装到 Codex** is
incomplete, separate route installation from catalog verification:

- The launcher can successfully write its local `openai_base_url` route while
  the existing Codex process is still using the old configuration.
- Fully quit Codex, including its background/tray `ChatGPT.exe` process on
  Microsoft Store Windows installations, then reopen it. Closing only the
  window is not a restart. Keep the launcher open while it verifies the
  catalog.
- Repeating the install step does not reload an already-running Codex process.
  It only writes the same route again and can reset the pending verification
  state.

For the C2C repository itself, verify the checkout and installed Skill path,
rebuild with `corepack pnpm install && corepack pnpm build`, then run:

```
c2c doctor -w hub --json
c2c status -w hub --json
```

If those checks are healthy but the separate Web GPT launcher or model picker
still fails, capture the OS, Codex version, launcher version, exact UI error,
and timestamp for the launcher issue. Do not change tunnel settings or delete
the saved route as a workaround: the launcher owns its route backup and is
expected to restore it when its Bridge is turned off.

### Everything was quit and ChatGPT can no longer connect
Closing the agent or terminal does not necessarily stop the detached bridge. If
the bridge or a temporary tunnel did stop and its address was reclaimed,
`c2c doctor -w hub --json` attempts recovery and reports the result, setting
`chatgptRepair.needed` when the connector needs the new address. Delete and
recreate only once doctor shows a healthy bridge, a healthy public tunnel and a
non-null `chatgptRepair.mcpUrl`; otherwise report the failure and keep the
existing connector. The Skill should then tell the user that the old address
expired, then follow the Skill's **reconnect after address reclaim** workflow,
including its connector ownership check: delete only the connector verified to
belong to this Hub (never on its name alone), create it again with the new
address, and never click Reconnect — the old URL is dead. Keep the original
repair report until the connector is recreated and the Workspace check passes. All registered projects share that
connector; leave other hubs' and legacy standalone connectors alone.

Mint the pairing code only when the ChatGPT Authorize form is on screen
(`c2c pair -w hub --json`). After the connector is recreated, doctor being green is not
enough: the saved ChatGPT conversation must pass `workspace_info` again. If
that old chat still cannot read the workspace, open a new chat in the same
Project (or switch long-chat) and continue there.

Fixed ChatGPT pages for first-time setup and later repair (do not hunt the UI):

- Developer mode (only if creating the connector says it is required; the current UI has no up-front toggle): https://chatgpt.com/#settings/Security
- Plugins hub (manage existing connectors): https://chatgpt.com/plugins
- Add a connector:
  https://chatgpt.com/plugins (then 新增 → 新增自訂 MCP 伺服器)

### Tunnel URL unreachable / ChatGPT says the connector is broken
Same as above: `c2c doctor -w hub --json`, then Delete + recreate the Hub
connector if `chatgptRepair.needed` and the conditions above hold. Mint a
pairing code with `c2c pair -w hub --json` only when the Authorize form is on
screen. With a stable hostname, doctor sets `namedRepair` instead: follow
`namedRepair.userMessage` (use `c2c tunnel login` only when login or certificate
recovery is needed) and run doctor again. Do not Delete the connector; the
address did not change.

### I have a Cloudflare domain and want a stable hostname
During first-time setup (or the next coding session, once), say you have a
Cloudflare account and give the domain. Codex opens a browser for Cloudflare
login, then keeps a stable hostname on that domain: `c2c-<project>.your-domain.com`,
or `c2c-hub-<first 6 characters of the hub id>.your-domain.com` for the shared Hub
(the id prefix keeps two Hubs on one domain apart; `c2c tunnel status -w hub --json`
prints the exact `hostname`). To stay on the temporary
address, say you do not have a domain. Switching later: tell Codex you want
the stable hostname; it runs `c2c tunnel choose -w hub --mode named --zone <domain>`.

### "配对码无效/过期"
Pairing codes are one-time and expire after ~5 minutes. Generate one only
when the ChatGPT Authorize page is ready:

```
c2c pair -w hub --json
```

Older codes become invalid immediately. Do not mint a code during `c2c doctor -w hub`.

### Temporary address keeps dropping on a UDP-filtered network
When `C2C_TUNNEL_PROTOCOL` is unset, C2C leaves the protocol choice to
cloudflared. If the network filters UDP and the tunnel reconnects over and over,
set `C2C_TUNNEL_PROTOCOL=http2` and restart the bridge.

### ChatGPT gets 401 on every tool call
The token is missing, invalid, revoked (for example by `c2c unpair -w hub`) or
expired (for example after a long offline period); inspect the error before
recovering. If the public address also changed, recreate the Hub connector as
described above; otherwise run Authorize again in ChatGPT and enter a fresh
pairing code. Never use Reconnect when the public address has been replaced.

### cloudflared is not installed
macOS: `brew install cloudflared`
Windows: `winget install Cloudflare.cloudflared`
Linux: see Cloudflare's package instructions.
The Skill installs this automatically during setup.
If cloudflared is installed in a custom location that is not on `PATH`, set
`C2C_CLOUDFLARED_PATH` to the executable's absolute path before running `c2c`.

### Every new agent chat “repairs” the connection / cannot write logs
The C2C state directory lives outside the project (macOS:
`~/Library/Application Support/agent-with-chatgpt`; Windows:
`%LOCALAPPDATA%\agent-with-chatgpt`; an existing `claude-with-chatgpt` or
`codex-with-chatgpt` folder is kept, see `c2c state-dir --json`). The agent's
default sandbox may not be able to write there, so each new chat looks like a
health-check failure. Claude Code: allow that directory in its sandbox/permissions.
Codex: see below.

`c2c setup -w hub`, `c2c doctor -w hub` and `c2c sandbox-allow` add that directory to
`[sandbox_workspace_write].writable_roots` in `<codex-home>/config.toml`, where
`<codex-home>` is a non-empty `CODEX_HOME` when set, otherwise `~/.codex`
(`%USERPROFILE%\.codex` on Windows). After that, later chats do not need
elevation.

### Port already in use
Handled automatically: an existing healthy bridge for the same workspace is
reused; anything else makes the bridge pick a free port. Configuration follows
automatically.

### Fixed hostname is configured, but the Named Tunnel does not start on Windows
`cert.pem` and the Named Tunnel credential are different files. `cert.pem`
proves that `cloudflared` has an account certificate; the tunnel still needs
`%USERPROFILE%\.cloudflared\<TUNNEL-UUID>.json` (or the file selected by
`TUNNEL_CRED_FILE`) to run. `c2c doctor -w hub --json` reports whether the certificate
is missing, the credential is missing or unreadable, the JSON is invalid, or
the saved Tunnel ID does not match. It never prints credential contents or
repairs the file automatically.

When the diagnostic says the credential is missing, recover the credential for
the existing Tunnel with `cloudflared tunnel token --cred-file` and then run
`c2c doctor -w hub --json` again. Do not paste the generated credential into ChatGPT or a
project file.

### Reading a file returns ACCESS_DENIED_SENSITIVE_FILE
Working as intended: the built-in rules always block `.env`, keys and
credentials. `.c2cignore` adds exclusions only when the file can be loaded (if it
cannot be read, only the built-in rules apply). `.env.example` is exempt from the
built-in rules, though `.c2cignore` can still exclude it.

### MCP file mutation fails
These errors come from the direct write tools: five text tools (`create_file`,
`write_file`, `edit_file`, `append_file`, `delete_file`) and `edit_document`.
They sit outside the normal C2C execution loop (the agent edits files; ChatGPT
does not) and are not a reason to enable writes or to re-authorize a healthy
read-only C2C session. Authorization and path-policy errors are shared by all
six; the text content and anchor errors apply to the text tools (for DOCX see
**Document tools fail**). Error `code` values and what to do:

| Code | Meaning and response |
| --- | --- |
| `INSUFFICIENT_SCOPE` | The token has no `workspace.write` (older tokens never had it), or the call was unauthenticated. Re-authorize only if direct writing is wanted |
| `WRITE_DISABLED` | The project's `.c2c.json` has `allowWrite` set to anything but `true`. Respect it; change it locally, with the user's approval. A single-project bridge reads `.c2c.json` at startup, so restart it for a change to apply; hub mode reads it on every call |
| `WRITE_NOT_ENABLED` | The local user has not approved remote writes for this project (never asked, declined, revoked, or the record is unreadable). Do not retry. Check `c2c workspace write-status -w <project> --json`; only when the user explicitly asked ChatGPT to make a change, follow **Workflow: writes by ChatGPT**. A change applies on the next call, with no restart |
| `WRITE_PROTECTED_PATH` | `.git`, `.gitmodules`, `.c2c.json`, `.c2cignore` and `.c2c/` are intentionally off limits. Do not work around it |
| `ACCESS_DENIED_SENSITIVE_FILE` | A sensitive-file pattern or `.c2cignore` matches the path |
| `PATH_OUTSIDE_WORKSPACE`, `INVALID_PATH` | The path escapes the workspace or uses a refused spelling (on Windows: `:`, trailing dot or space, device names) |
| `HASH_MISMATCH` | The file changed after it was read. Read it again, reassess the change and use the new `sha256`; never retry blindly |
| `EDIT_NO_MATCH` | A nonempty `old_string` is not in the file. Re-read and correct the anchor. (An empty `old_string` is rejected earlier as invalid tool input.) |
| `EDIT_AMBIGUOUS` | `old_string` matches more than once. Add surrounding context |
| `FILE_EXISTS` | `create_file` never overwrites. Use `write_file` or `edit_file` with the current `sha256` |
| `PARENT_NOT_FOUND` | Directories are not created automatically. Create the parent first |
| `FILE_TOO_LARGE`, `CONTENT_TOO_LARGE` | New content is limited to 1 MiB per call; files above 5 MiB cannot be changed |
| `BINARY_FILE`, `INVALID_TEXT` | Text changes need valid UTF-8 without NUL characters (delete accepts any regular file) |
| `NOT_A_FILE`, `FILE_NOT_FOUND` | The target is a directory or does not exist |
| `WRITE_FAILED` | The file system refused the operation (the errno is in the message). Check permissions, a locked file, and `c2c logs -w hub` |

### Document tools fail

Document tools support only trusted DOCX files. See
[Document access](document-access.md) for limits, dependencies and rendering
caveats. Install or configure missing dependencies locally on the bridge host,
not through ChatGPT or MCP. A dependency failure is not a connector failure.

| Code | Meaning and response |
| --- | --- |
| `UNSUPPORTED_DOCUMENT` | Only .docx is supported. Select a DOCX file |
| `DOCUMENT_PYTHON_UNAVAILABLE` | Python could not start. Check the executable on PATH or set `C2C_PYTHON_PATH` locally |
| `DOCUMENT_LXML_UNAVAILABLE` | lxml could not be imported. Install it locally in the selected Python environment (see scripts/document-access/requirements.txt), or point `C2C_PYTHON_PATH` at a Python with lxml |
| `DOCUMENT_WORD_UNAVAILABLE` | PowerShell could not start, or a recognized Word COM startup error occurred (other Word failures report `DOCUMENT_WORKER_FAILED`). Check the local Windows Word installation and COM availability |
| `DOCUMENT_RENDER_UNSUPPORTED` | Word rendering is unsupported on this OS. Editing and page rendering require Windows with Word |
| `DOCUMENT_PDFTOPPM_UNAVAILABLE` | Poppler pdftoppm could not start. Check its local installation or set `C2C_PDFTOPPM_PATH` |
| `DOCUMENT_WORKER_TIMEOUT` | A worker exceeded its timeout (Python/pdftoppm 30 s, Word 60 s). Check local diagnostics and document complexity |
| `DOCUMENT_WORKER_FAILED` | Other worker failure, including unclassified dependency errors. Inspect the diagnostic and local logs; do not bypass candidate validation |
| `DOCUMENT_OUTPUT_LIMIT` | Worker stdout exceeded 100 MiB. Use a smaller document; block pagination does not reduce parser output |
| `DOCUMENT_REJECTED` | The parser rejected ZIP/XML or disallowed package content. Inspect the reason locally; never bypass the checks |
| `DOCUMENT_EDIT_UNSUPPORTED` | Invalid or duplicate paragraph ID, mixed formatting, or unsupported edit structure. Read the document again and choose a supported plain-text paragraph |
| `DOCUMENT_TEXT_MISMATCH` | Paragraph text differs from expected_text. Call `read_document` again, reassess and use the fresh sha256 and expected_text |
| `IMAGE_NOT_FOUND` | Embedded image ID was not found. Use an ID returned by a fresh `read_document` |
| `UNSUPPORTED_IMAGE` | Embedded image is not PNG or JPEG. Inspect a rendered page if appropriate |

For `HASH_MISMATCH`, reread with `read_document` and reassess before retrying.
For `WRITE_NOT_ENABLED` and other permission errors, follow the existing file
mutation table above; do not retry without local consent. Read inputs are
limited to 32 MiB, images/pages to 10 MiB, and edits to 5 MiB per file and
1 MiB per edits JSON (`FILE_TOO_LARGE` / `CONTENT_TOO_LARGE`).
For `FILE_NOT_FOUND`, check the document path or requested page.
Missing Python or Poppler diagnostics may include local executable paths;
review them before sharing.

### I cannot see Projects in the ChatGPT sidebar
In the built-in ChatGPT browser, the agent opens **Chats → … → Organize by
project** if Projects are hidden. **Bind Project** checks for an exact workspace
name match. It resumes this session’s active chat if usable in that Project,
or opens a new chat there. If the list confirms no match, the agent creates
the Project with **project-only memory**. If the list or memory selector is
unavailable, the agent reports the browser blocker.

### This workspace opened the wrong ChatGPT Project
Do not pick another project by name automatically. Open the collection that
matches this workspace and tell Codex「已找到」, or say you want the old
long-chat instead. In Project mode each workspace has its own ChatGPT Project,
and all of them share the Hub connector.

### Completely stuck
```
c2c stop -w hub
c2c setup -w hub
```

re-creates the bridge, tunnel and pairing session from scratch. Existing
authorizations stay valid unless you also ran `c2c unpair`.
